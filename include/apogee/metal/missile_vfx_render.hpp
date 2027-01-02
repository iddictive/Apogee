#pragma once

// Optional Apple Metal renderer wrapper for Apogee missile VFX.
// Uses Foundation + Metal + simd ONLY (zero AppKit lock-in — portable to macOS, iOS, iPadOS, visionOS).
// Wraps MSL pipeline compilation & caching, procedural 256x256 8x8 premultiplied wispy smoke atlas
// synthesis, grow-only GPU sprite buffer upload, and single-call encode(...) for apogee::vfx::PreparedFrame.

#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include <simd/simd.h>

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <vector>

#include "../missile_vfx.hpp"
#include "missile_vfx_shaders.hpp"

namespace apogee::metal
{

/// Exact 128-byte uniform layout matching MSL `struct V` in missileVfxMSL.
struct alignas(16) ViewUniforms
{
    simd_float4x4 viewProjection;
    simd_float4 eye;
    simd_float4 right;
    simd_float4 up;
    simd_float4 viewport;
};

static_assert(sizeof(ViewUniforms) == 128, "ViewUniforms must match MSL struct V (128 bytes)");
static_assert(alignof(ViewUniforms) == 16, "ViewUniforms must be 16-byte aligned");
static_assert(offsetof(ViewUniforms, viewProjection) == 0, "ViewUniforms::viewProjection offset mismatch");
static_assert(offsetof(ViewUniforms, eye) == 64, "ViewUniforms::eye offset mismatch");
static_assert(offsetof(ViewUniforms, right) == 80, "ViewUniforms::right offset mismatch");
static_assert(offsetof(ViewUniforms, up) == 96, "ViewUniforms::up offset mismatch");
static_assert(offsetof(ViewUniforms, viewport) == 112, "ViewUniforms::viewport offset mismatch");

static_assert(sizeof(apogee::vfx::Sprite) == 80, "apogee::vfx::Sprite must match MSL struct S (80 bytes)");
static_assert(offsetof(apogee::vfx::Sprite, positionSize) == 0, "Sprite::positionSize offset mismatch");
static_assert(offsetof(apogee::vfx::Sprite, axisLength) == 16, "Sprite::axisLength offset mismatch");
static_assert(offsetof(apogee::vfx::Sprite, params) == 32, "Sprite::params offset mismatch");
static_assert(offsetof(apogee::vfx::Sprite, color) == 48, "Sprite::color offset mismatch");
static_assert(offsetof(apogee::vfx::Sprite, bend) == 64, "Sprite::bend offset mismatch");

struct RenderOptions
{
    MTLCullMode cullMode = MTLCullModeNone; // MTLCullModeNone supports eyeInside; MTLCullModeBack valid for exterior cameras
    bool depthTest = true;                  // Compare against attached depth texture when depth != nil
    bool reverseZ = false;                  // Used directly when autoDetectReverseZ == false
    bool autoDetectReverseZ = true;         // Infers reverse-Z from projection.columns[3].z > 0
    id<MTLTexture> smokeAtlas = nil;        // Optional custom 8x8 atlas; nil uses built-in procedural 256x256 atlas
};

namespace detail
{

[[nodiscard]] inline float hashU32(uint32_t h) noexcept
{
    h ^= h >> 16u;
    h *= 0x7feb352du;
    h ^= h >> 15u;
    h *= 0x846ca68bu;
    h ^= h >> 16u;
    return float(h & 0x00ffffffu) * (1.0f / 16777216.0f);
}

[[nodiscard]] inline float valueNoise2D(float x, float y, uint32_t seed) noexcept
{
    const float fx = std::floor(x);
    const float fy = std::floor(y);
    const int32_t ix = static_cast<int32_t>(fx);
    const int32_t iy = static_cast<int32_t>(fy);
    float tx = x - fx;
    float ty = y - fy;
    tx = tx * tx * (3.0f - 2.0f * tx);
    ty = ty * ty * (3.0f - 2.0f * ty);

    const auto sample = [seed](int32_t cx, int32_t cy) noexcept -> float {
        const uint32_t ux = static_cast<uint32_t>(cx);
        const uint32_t uy = static_cast<uint32_t>(cy);
        return hashU32(ux * 0x9e3779b1u ^ uy * 0x85ebca77u ^ seed);
    };
    const float a = sample(ix, iy);
    const float b = sample(ix + 1, iy);
    const float c = sample(ix, iy + 1);
    const float d = sample(ix + 1, iy + 1);
    const float ab = a + (b - a) * tx;
    const float cd = c + (d - c) * tx;
    return ab + (cd - ab) * ty;
}

[[nodiscard]] inline float fbm2D(float x, float y, uint32_t seed) noexcept
{
    float sum = 0.0f;
    float amp = 0.56f;
    float freq = 1.0f;
    for (int oct = 0; oct < 3; ++oct) {
        sum += amp * valueNoise2D(x * freq, y * freq, seed + static_cast<uint32_t>(oct) * 0x27d4eb2du);
        freq *= 2.05f;
        amp *= 0.48f;
    }
    return sum;
}

[[nodiscard]] inline bool isFiniteMatrix(const simd_float4x4 &m) noexcept
{
    for (int c = 0; c < 4; ++c) {
        const simd_float4 col = m.columns[c];
        if (!std::isfinite(col.x) || !std::isfinite(col.y) || !std::isfinite(col.z) || !std::isfinite(col.w)) {
            return false;
        }
    }
    return true;
}

} // namespace detail

class MissileVfxRenderer
{
public:
    MissileVfxRenderer() = default;

    /// Build a deterministic 256x256 (8x8 tile) premultiplied RGBA8 wispy smoke atlas.
    /// Zero AppKit / CoreGraphics dependencies: pure CPU synthesis uploaded to Metal.
    [[nodiscard]] static id<MTLTexture> createProceduralSmokeAtlas(id<MTLDevice> device)
    {
        if (!device) return nil;
        constexpr NSUInteger kCells = 8u;
        constexpr NSUInteger kCellSize = 32u;
        constexpr NSUInteger kSize = kCells * kCellSize; // 256x256

        std::vector<uint8_t> rgba(kSize * kSize * 4u, 0u);

        for (NSUInteger cy = 0u; cy < kCells; ++cy) {
            for (NSUInteger cx = 0u; cx < kCells; ++cx) {
                const uint32_t tileIdx = static_cast<uint32_t>(cy * kCells + cx);
                const float ageFrac = float(tileIdx) / 63.0f;
                // Smoothly evolving curl/drift phase across the 64-frame flipbook so adjacent frames cross-fade cleanly.
                const float swirl = ageFrac * 2.4f;
                const float radiusScale = 0.72f + 0.16f * std::sin(ageFrac * 3.14159265f);
                const uint32_t tileSeed = 0x51a7c3d1u ^ ((tileIdx / 4u) * 0x9e3779b1u);

                for (NSUInteger ly = 0u; ly < kCellSize; ++ly) {
                    for (NSUInteger lx = 0u; lx < kCellSize; ++lx) {
                        const float u = (float(lx) + 0.5f) / float(kCellSize);
                        const float v = (float(ly) + 0.5f) / float(kCellSize);
                        const float px = u * 2.0f - 1.0f;
                        const float py = v * 2.0f - 1.0f;
                        const float r = std::hypot(px, py);

                        const float warpX = detail::fbm2D(px * 2.1f + swirl, py * 2.1f - swirl * 0.6f, tileSeed) - 0.5f;
                        const float warpY = detail::fbm2D(px * 2.1f - swirl * 0.5f + 7.3f, py * 2.1f + swirl, tileSeed + 17u) - 0.5f;
                        const float wisps = detail::fbm2D((px + warpX * 0.65f) * 3.0f + ageFrac * 1.6f,
                                                          (py + warpY * 0.65f) * 3.0f - ageFrac * 1.1f,
                                                          tileSeed + 53u);

                        // Soft radial puff envelope clamped cleanly to 0 before tile border to prevent atlas bleed.
                        const float radial = std::clamp(1.0f - (r / radiusScale), 0.0f, 1.0f);
                        const float radialSmooth = radial * radial * (3.0f - 2.0f * radial);
                        const float edgeGuard = std::clamp((0.94f - std::max(std::abs(px), std::abs(py))) / 0.14f, 0.0f, 1.0f);
                        const float density = std::clamp(radialSmooth * (0.48f + 0.92f * wisps) * edgeGuard, 0.0f, 1.0f);
                        const float alpha = std::pow(density, 1.05f) * (0.94f - 0.24f * ageFrac);

                        // Subtle directional top-left internal shading for volumetric puff detail.
                        const float shade = std::clamp(0.70f + 0.26f * wisps - 0.12f * py + 0.06f * px, 0.55f, 1.0f);
                        const uint8_t a8 = static_cast<uint8_t>(std::clamp(std::lround(alpha * 255.0f), 0l, 255l));
                        const uint8_t c8 = static_cast<uint8_t>(std::clamp(std::lround(shade * alpha * 255.0f), 0l, 255l));

                        const NSUInteger gx = cx * kCellSize + lx;
                        const NSUInteger gy = cy * kCellSize + ly;
                        const std::size_t off = (gy * kSize + gx) * 4u;
                        rgba[off + 0u] = c8;
                        rgba[off + 1u] = c8;
                        rgba[off + 2u] = c8;
                        rgba[off + 3u] = a8;
                    }
                }
            }
        }

        MTLTextureDescriptor *desc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                                                        width:kSize
                                                                                       height:kSize
                                                                                    mipmapped:NO];
        desc.storageMode = MTLStorageModeShared;
        desc.usage = MTLTextureUsageShaderRead;
        id<MTLTexture> tex = [device newTextureWithDescriptor:desc];
        if (!tex) return nil;
        [tex replaceRegion:MTLRegionMake2D(0, 0, kSize, kSize)
               mipmapLevel:0
                 withBytes:rgba.data()
               bytesPerRow:kSize * 4u];
        return tex;
    }

    /// Build ViewUniforms directly from camera view/projection matrices and viewport {x, y, width, height}.
    [[nodiscard]] static bool buildViewUniforms(const simd_float4x4 &view,
                                                const simd_float4x4 &projection,
                                                simd_float4 viewport,
                                                ViewUniforms &out) noexcept
    {
        if (!detail::isFiniteMatrix(view) || !detail::isFiniteMatrix(projection)) return false;
        if (!std::isfinite(viewport.x) || !std::isfinite(viewport.y) ||
            !std::isfinite(viewport.z) || !std::isfinite(viewport.w) ||
            viewport.z <= 0.0f || viewport.w <= 0.0f) {
            return false;
        }
        const float viewDet = simd_determinant(view);
        if (!std::isfinite(viewDet) || std::abs(viewDet) < 1.e-12f) return false;

        const simd_float4x4 invView = simd_inverse(view);
        const simd_float4x4 vp = simd_mul(projection, view);
        if (!detail::isFiniteMatrix(invView) || !detail::isFiniteMatrix(vp)) return false;

        out.viewProjection = vp;
        out.eye = simd_make_float4(invView.columns[3].xyz, 1.0f);
        out.right = simd_make_float4(invView.columns[0].xyz, 0.0f);
        out.up = simd_make_float4(invView.columns[1].xyz, 0.0f);
        out.viewport = viewport;
        return true;
    }

    /// Pre-compile shaders, pipeline state, depth-stencil states, and procedural 8x8 smoke atlas.
    bool prepare(id<MTLDevice> device,
                 MTLPixelFormat colorFormat,
                 MTLPixelFormat depthFormat = MTLPixelFormatDepth32Float,
                 NSUInteger sampleCount = 1u)
    {
        if (!device || colorFormat == MTLPixelFormatInvalid || sampleCount == 0u) return false;
        if (device_ == device && pipeline_ && colorFormat_ == colorFormat &&
            depthFormat_ == depthFormat && sampleCount_ == sampleCount && smokeAtlas_) {
            return true;
        }

        if (device_ != device) {
            device_ = device;
            library_ = nil;
            pipeline_ = nil;
            depthLessEq_ = nil;
            depthGreaterEq_ = nil;
            depthAlways_ = nil;
            smokeAtlas_ = nil;
            instanceBuffer_ = nil;
            instanceCapacity_ = 0u;
        }

        NSError *error = nil;
        if (!library_) {
            NSString *src = [NSString stringWithUTF8String:missileVfxMSL];
            library_ = [device newLibraryWithSource:src options:nil error:&error];
            if (!library_) {
                std::fprintf(stderr, "[ApogeeMetal] missile_vfx shader compile failed: %s\n",
                             error ? error.localizedDescription.UTF8String : "unknown error");
                return false;
            }
        }

        if (!smokeAtlas_) {
            smokeAtlas_ = createProceduralSmokeAtlas(device);
            if (!smokeAtlas_) return false;
        }

        id<MTLFunction> vsFunc = [library_ newFunctionWithName:@"missile_vfx_vs"];
        id<MTLFunction> fsFunc = [library_ newFunctionWithName:@"missile_vfx_fs"];
        if (!vsFunc || !fsFunc) {
            std::fprintf(stderr, "[ApogeeMetal] missing missile_vfx_vs or missile_vfx_fs entry point\n");
            return false;
        }

        MTLRenderPipelineDescriptor *desc = [MTLRenderPipelineDescriptor new];
        desc.vertexFunction = vsFunc;
        desc.fragmentFunction = fsFunc;
        desc.rasterSampleCount = sampleCount;
        MTLRenderPipelineColorAttachmentDescriptor *att = desc.colorAttachments[0];
        att.pixelFormat = colorFormat;
        att.blendingEnabled = YES;
        att.rgbBlendOperation = MTLBlendOperationAdd;
        att.alphaBlendOperation = MTLBlendOperationAdd;
        att.sourceRGBBlendFactor = MTLBlendFactorOne;
        att.sourceAlphaBlendFactor = MTLBlendFactorOne;
        att.destinationRGBBlendFactor = MTLBlendFactorOneMinusSourceAlpha;
        att.destinationAlphaBlendFactor = MTLBlendFactorOneMinusSourceAlpha;
        desc.depthAttachmentPixelFormat = depthFormat;

        pipeline_ = [device newRenderPipelineStateWithDescriptor:desc error:&error];
        if (!pipeline_) {
            std::fprintf(stderr, "[ApogeeMetal] pipeline creation failed: %s\n",
                         error ? error.localizedDescription.UTF8String : "unknown error");
            return false;
        }

        if (!depthLessEq_) {
            MTLDepthStencilDescriptor *dsd = [MTLDepthStencilDescriptor new];
            dsd.depthWriteEnabled = NO;
            dsd.depthCompareFunction = MTLCompareFunctionLessEqual;
            depthLessEq_ = [device newDepthStencilStateWithDescriptor:dsd];

            dsd.depthCompareFunction = MTLCompareFunctionGreaterEqual;
            depthGreaterEq_ = [device newDepthStencilStateWithDescriptor:dsd];

            dsd.depthCompareFunction = MTLCompareFunctionAlways;
            depthAlways_ = [device newDepthStencilStateWithDescriptor:dsd];
            if (!depthLessEq_ || !depthGreaterEq_ || !depthAlways_) return false;
        }

        colorFormat_ = colorFormat;
        depthFormat_ = depthFormat;
        sampleCount_ = sampleCount;
        return true;
    }

    /// Encode sprites and 3D volume boxes into an already-active render command encoder.
    bool encodeIntoEncoder(id<MTLDevice> device,
                           id<MTLRenderCommandEncoder> encoder,
                           MTLPixelFormat colorFormat,
                           MTLPixelFormat depthFormat,
                           NSUInteger sampleCount,
                           const simd_float4x4 &view,
                           const simd_float4x4 &projection,
                           simd_float4 viewport,
                           const apogee::vfx::Sprite *sprites,
                           std::size_t spriteCount,
                           std::size_t volumeCount,
                           const RenderOptions &options = {})
    {
        if (!device || !encoder) return false;
        const std::size_t total = spriteCount + volumeCount;
        if (total == 0u) return true;
        if (!sprites) return false;

        ViewUniforms uniforms{};
        if (!buildViewUniforms(view, projection, viewport, uniforms)) return false;
        if (!prepare(device, colorFormat, depthFormat, sampleCount)) return false;

        if (!uploadSprites(device, sprites, total)) return false;

        id<MTLTexture> atlas = options.smokeAtlas ? options.smokeAtlas : smokeAtlas_;
        if (!atlas) return false;

        const bool hasDepth = (depthFormat != MTLPixelFormatInvalid);
        const bool isReverseZ = options.autoDetectReverseZ ? (projection.columns[3].z > 0.0f) : options.reverseZ;
        id<MTLDepthStencilState> dsState = (!hasDepth || !options.depthTest)
            ? depthAlways_
            : (isReverseZ ? depthGreaterEq_ : depthLessEq_);

        [encoder setRenderPipelineState:pipeline_];
        if (hasDepth) {
            [encoder setDepthStencilState:dsState];
        }
        [encoder setFrontFacingWinding:MTLWindingCounterClockwise];
        [encoder setCullMode:options.cullMode];
        [encoder setViewport:MTLViewport{
            double(viewport.x), double(viewport.y),
            double(viewport.z), double(viewport.w),
            0.0, 1.0
        }];
        [encoder setVertexBytes:&uniforms length:sizeof(uniforms) atIndex:0];
        [encoder setFragmentBytes:&uniforms length:sizeof(uniforms) atIndex:0];
        [encoder setFragmentTexture:atlas atIndex:0];

        if (spriteCount > 0u) {
            [encoder setVertexBuffer:instanceBuffer_ offset:0u atIndex:1];
            [encoder setFragmentBuffer:instanceBuffer_ offset:0u atIndex:1];
            [encoder drawPrimitives:MTLPrimitiveTypeTriangle
                        vertexStart:0u
                        vertexCount:6u
                      instanceCount:static_cast<NSUInteger>(spriteCount)];
        }
        if (volumeCount > 0u) {
            // sizeof(Sprite) == 80 bytes (16-byte aligned), keeping instanceId zero-based for volume slice.
            const NSUInteger volByteOffset = static_cast<NSUInteger>(spriteCount * sizeof(apogee::vfx::Sprite));
            [encoder setVertexBuffer:instanceBuffer_ offset:volByteOffset atIndex:1];
            [encoder setFragmentBuffer:instanceBuffer_ offset:volByteOffset atIndex:1];
            [encoder drawPrimitives:MTLPrimitiveTypeTriangle
                        vertexStart:0u
                        vertexCount:36u
                      instanceCount:static_cast<NSUInteger>(volumeCount)];
        }
        return true;
    }

    /// Single-call convenience encode creating a load-preserving render pass over (target, depth).
    bool encode(id<MTLDevice> device,
                id<MTLCommandBuffer> command,
                id<MTLTexture> target,
                id<MTLTexture> depth,
                const simd_float4x4 &view,
                const simd_float4x4 &projection,
                simd_float4 viewport,
                const apogee::vfx::PreparedFrame &frame,
                const RenderOptions &options = {})
    {
        if (frame.spriteCount + frame.volumeCount > frame.sprites.size()) return false;
        return encode(device, command, target, depth, view, projection, viewport,
                      frame.sprites.data(), frame.spriteCount, frame.volumeCount, options);
    }

    /// Single-call convenience encode from raw Sprite slice (billboard sprites followed by 3D volumes).
    bool encode(id<MTLDevice> device,
                id<MTLCommandBuffer> command,
                id<MTLTexture> target,
                id<MTLTexture> depth,
                const simd_float4x4 &view,
                const simd_float4x4 &projection,
                simd_float4 viewport,
                const apogee::vfx::Sprite *sprites,
                std::size_t spriteCount,
                std::size_t volumeCount,
                const RenderOptions &options = {})
    {
        if (!device || !command || !target) return false;
        if (depth && (depth.width != target.width || depth.height != target.height || depth.sampleCount != target.sampleCount)) {
            return false;
        }
        if (spriteCount + volumeCount == 0u) return true;

        const MTLPixelFormat depthFmt = depth ? depth.pixelFormat : MTLPixelFormatInvalid;
        if (!prepare(device, target.pixelFormat, depthFmt, target.sampleCount)) return false;

        MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
        pass.colorAttachments[0].texture = target;
        pass.colorAttachments[0].loadAction = MTLLoadActionLoad;
        pass.colorAttachments[0].storeAction = MTLStoreActionStore;
        if (depth) {
            pass.depthAttachment.texture = depth;
            pass.depthAttachment.loadAction = MTLLoadActionLoad;
            pass.depthAttachment.storeAction = MTLStoreActionStore;
        }

        id<MTLRenderCommandEncoder> encoder = [command renderCommandEncoderWithDescriptor:pass];
        if (!encoder) return false;
        const bool ok = encodeIntoEncoder(device, encoder, target.pixelFormat, depthFmt, target.sampleCount,
                                          view, projection, viewport, sprites, spriteCount, volumeCount, options);
        [encoder endEncoding];
        return ok;
    }

    [[nodiscard]] id<MTLLibrary> library() const noexcept { return library_; }
    [[nodiscard]] id<MTLRenderPipelineState> pipeline() const noexcept { return pipeline_; }
    [[nodiscard]] id<MTLTexture> smokeAtlas() const noexcept { return smokeAtlas_; }

private:
    bool uploadSprites(id<MTLDevice> device, const apogee::vfx::Sprite *sprites, std::size_t count)
    {
        const NSUInteger neededBytes = static_cast<NSUInteger>(count * sizeof(apogee::vfx::Sprite));
        if (!instanceBuffer_ || instanceCapacity_ < neededBytes) {
            const NSUInteger allocBytes = std::max<NSUInteger>(neededBytes, std::max<NSUInteger>(4096u, instanceCapacity_ * 2u));
            instanceBuffer_ = [device newBufferWithLength:allocBytes options:MTLResourceStorageModeShared];
            if (!instanceBuffer_) return false;
            instanceCapacity_ = allocBytes;
        }
        std::memcpy(instanceBuffer_.contents, sprites, neededBytes);
        return true;
    }

    id<MTLDevice> device_ = nil;
    id<MTLLibrary> library_ = nil;
    id<MTLRenderPipelineState> pipeline_ = nil;
    id<MTLDepthStencilState> depthLessEq_ = nil;
    id<MTLDepthStencilState> depthGreaterEq_ = nil;
    id<MTLDepthStencilState> depthAlways_ = nil;
    id<MTLTexture> smokeAtlas_ = nil;
    id<MTLBuffer> instanceBuffer_ = nil;
    NSUInteger instanceCapacity_ = 0u;
    MTLPixelFormat colorFormat_ = MTLPixelFormatInvalid;
    MTLPixelFormat depthFormat_ = MTLPixelFormatInvalid;
    NSUInteger sampleCount_ = 0u;
};

} // namespace apogee::metal
