#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include <simd/simd.h>

#include <apogee/metal/missile_vfx_render.hpp>
#include <apogee/metal/missile_vfx_shaders.hpp>
#include <apogee/missile_vfx.hpp>

#include <algorithm>
#include <cassert>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <vector>

namespace
{

simd_float4x4 lookAt(simd_float3 eye, simd_float3 target, simd_float3 worldUp = simd_make_float3(0.f, 1.f, 0.f))
{
    const simd_float3 z = simd_normalize(eye - target);
    simd_float3 upRef = worldUp;
    if (std::abs(simd_dot(z, upRef)) > 0.99f) {
        upRef = simd_make_float3(0.f, 0.f, 1.f);
    }
    const simd_float3 x = simd_normalize(simd_cross(upRef, z));
    const simd_float3 y = simd_cross(z, x);
    return simd_matrix(
        simd_make_float4(x.x, y.x, z.x, 0.f),
        simd_make_float4(x.y, y.y, z.y, 0.f),
        simd_make_float4(x.z, y.z, z.z, 0.f),
        simd_make_float4(-simd_dot(x, eye), -simd_dot(y, eye), -simd_dot(z, eye), 1.f));
}

simd_float4x4 perspectiveStandardZ(float aspect, float fovDeg = 52.f, float nearZ = 0.5f, float farZ = 6000.f)
{
    const float f = 1.f / std::tanf(fovDeg * 3.14159265f / 360.f);
    return simd_matrix(
        simd_make_float4(f / aspect, 0.f, 0.f, 0.f),
        simd_make_float4(0.f, f, 0.f, 0.f),
        simd_make_float4(0.f, 0.f, farZ / (nearZ - farZ), -1.f),
        simd_make_float4(0.f, 0.f, (nearZ * farZ) / (nearZ - farZ), 0.f));
}

simd_float4x4 perspectiveReverseZ(float aspect, float fovDeg = 52.f, float nearZ = 0.5f, float farZ = 6000.f)
{
    const float f = 1.f / std::tanf(fovDeg * 3.14159265f / 360.f);
    return simd_matrix(
        simd_make_float4(f / aspect, 0.f, 0.f, 0.f),
        simd_make_float4(0.f, f, 0.f, 0.f),
        simd_make_float4(0.f, 0.f, nearZ / (farZ - nearZ), -1.f),
        simd_make_float4(0.f, 0.f, (nearZ * farZ) / (farZ - nearZ), 0.f));
}

struct FrameStats
{
    double luma = 0.0;
    double r = 0.0;
    double g = 0.0;
    double b = 0.0;
    double exR = 0.0;
    double exG = 0.0;
    double exB = 0.0;
    double peakLuma = 0.0;
    double cx = 0.0;
    double cy = 0.0;
    double spreadX = 0.0;
    double spreadY = 0.0;
    double activeMass = 0.0;
    std::size_t activePixels = 0u;
    std::vector<uint8_t> rgba;

    double warmRB() const { return exR - exB; }
};

FrameStats readStats(id<MTLTexture> tex, double bgR = 5.1, double bgG = 7.65, double bgB = 12.75)
{
    const NSUInteger w = tex.width;
    const NSUInteger h = tex.height;
    FrameStats out{};
    out.rgba.resize(w * h * 4u);
    [tex getBytes:out.rgba.data()
      bytesPerRow:w * 4u
       fromRegion:MTLRegionMake2D(0u, 0u, w, h)
      mipmapLevel:0u];

    double sr = 0.0, sg = 0.0, sb = 0.0, sl = 0.0;
    double ser = 0.0, seg = 0.0, seb = 0.0;
    double wSum = 0.0, wx = 0.0, wy = 0.0;
    for (NSUInteger y = 0u; y < h; ++y) {
        for (NSUInteger x = 0u; x < w; ++x) {
            const std::size_t i = (y * w + x) * 4u;
            const double r = out.rgba[i + 0u];
            const double g = out.rgba[i + 1u];
            const double b = out.rgba[i + 2u];
            const double lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            sr += r;
            sg += g;
            sb += b;
            sl += lum;
            out.peakLuma = std::max(out.peakLuma, lum);
            const double dr = std::max(0.0, r - bgR);
            const double dg = std::max(0.0, g - bgG);
            const double db = std::max(0.0, b - bgB);
            const double ex = dr + dg + db;
            if (ex > 4.0) {
                ser += dr;
                seg += dg;
                seb += db;
                wSum += ex;
                wx += ex * double(x);
                wy += ex * double(y);
                ++out.activePixels;
            }
        }
    }
    const double n = double(w * h);
    out.r = sr / n;
    out.g = sg / n;
    out.b = sb / n;
    out.luma = sl / n;
    out.activeMass = wSum / n;
    if (out.activePixels > 0u) {
        const double an = double(out.activePixels);
        out.exR = ser / an;
        out.exG = seg / an;
        out.exB = seb / an;
    }
    if (wSum > 1e-6) {
        out.cx = wx / wSum;
        out.cy = wy / wSum;
        double vx = 0.0, vy = 0.0;
        for (NSUInteger y = 0u; y < h; ++y) {
            for (NSUInteger x = 0u; x < w; ++x) {
                const std::size_t i = (y * w + x) * 4u;
                const double ex = std::max(0.0, double(out.rgba[i]) - bgR)
                                + std::max(0.0, double(out.rgba[i + 1u]) - bgG)
                                + std::max(0.0, double(out.rgba[i + 2u]) - bgB);
                if (ex > 4.0) {
                    const double dx = double(x) - out.cx;
                    const double dy = double(y) - out.cy;
                    vx += ex * dx * dx;
                    vy += ex * dy * dy;
                }
            }
        }
        out.spreadX = std::sqrt(vx / wSum);
        out.spreadY = std::sqrt(vy / wSum);
    }
    return out;
}

double meanAbsDelta(const FrameStats &a, const FrameStats &b)
{
    assert(a.rgba.size() == b.rgba.size() && !a.rgba.empty());
    double sum = 0.0;
    for (std::size_t i = 0u; i < a.rgba.size(); i += 4u) {
        sum += std::abs(int(a.rgba[i + 0u]) - int(b.rgba[i + 0u]))
             + std::abs(int(a.rgba[i + 1u]) - int(b.rgba[i + 1u]))
             + std::abs(int(a.rgba[i + 2u]) - int(b.rgba[i + 2u]));
    }
    return sum / double((a.rgba.size() / 4u) * 3u);
}

void clearTarget(id<MTLCommandBuffer> cmd,
                 id<MTLTexture> color,
                 id<MTLTexture> depth,
                 double cr = 0.02,
                 double cg = 0.03,
                 double cb = 0.05,
                 double clearDepth = 1.0)
{
    MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
    pass.colorAttachments[0].texture = color;
    pass.colorAttachments[0].loadAction = MTLLoadActionClear;
    pass.colorAttachments[0].clearColor = MTLClearColorMake(cr, cg, cb, 1.0);
    pass.colorAttachments[0].storeAction = MTLStoreActionStore;
    if (depth) {
        pass.depthAttachment.texture = depth;
        pass.depthAttachment.loadAction = MTLLoadActionClear;
        pass.depthAttachment.clearDepth = clearDepth;
        pass.depthAttachment.storeAction = MTLStoreActionStore;
    }
    id<MTLRenderCommandEncoder> enc = [cmd renderCommandEncoderWithDescriptor:pass];
    [enc endEncoding];
}

FrameStats renderBatch(id<MTLDevice> device,
                       id<MTLCommandQueue> queue,
                       apogee::metal::MissileVfxRenderer &renderer,
                       id<MTLTexture> color,
                       id<MTLTexture> depth,
                       const simd_float4x4 &view,
                       const simd_float4x4 &proj,
                       simd_float4 vp,
                       const apogee::vfx::Sprite *sprites,
                       std::size_t spriteCount,
                       std::size_t volumeCount,
                       MTLCullMode cullMode,
                       double clearDepth = 1.0)
{
    id<MTLCommandBuffer> cmd = [queue commandBuffer];
    assert(cmd != nil);
    clearTarget(cmd, color, depth, 0.02, 0.03, 0.05, clearDepth);
    apogee::metal::RenderOptions opts{};
    opts.cullMode = cullMode;
    const bool ok = renderer.encode(device, cmd, color, depth, view, proj, vp,
                                    sprites, spriteCount, volumeCount, opts);
    assert(ok);
    [cmd commit];
    [cmd waitUntilCompleted];
    assert(cmd.status == MTLCommandBufferStatusCompleted);
    return readStats(color);
}

FrameStats renderFrame(id<MTLDevice> device,
                       id<MTLCommandQueue> queue,
                       apogee::metal::MissileVfxRenderer &renderer,
                       id<MTLTexture> color,
                       id<MTLTexture> depth,
                       const simd_float4x4 &view,
                       const simd_float4x4 &proj,
                       simd_float4 vp,
                       const apogee::vfx::PreparedFrame &frame,
                       MTLCullMode cullMode,
                       double clearDepth = 1.0)
{
    return renderBatch(device, queue, renderer, color, depth, view, proj, vp,
                       frame.sprites.data(), frame.spriteCount, frame.volumeCount, cullMode, clearDepth);
}

} // namespace

int main()
{
    @autoreleasepool {
        // 0) Static ABI layout verification
        static_assert(sizeof(apogee::vfx::Sprite) == 80);
        static_assert(sizeof(apogee::metal::ViewUniforms) == 128);

        id<MTLDevice> device = MTLCreateSystemDefaultDevice();
        if (!device) {
            std::printf("No Metal device available; skipping Apogee Metal GPU test.\n");
            return 0;
        }
        std::printf("Metal GPU device: %s\n", device.name.UTF8String);

        id<MTLCommandQueue> queue = [device newCommandQueue];
        assert(queue != nil);

        // 1) Zero-warning live MSL compilation & entry-point reflection
        {
            NSError *err = nil;
            NSString *src = [NSString stringWithUTF8String:apogee::metal::missileVfxMSL];
            id<MTLLibrary> lib = [device newLibraryWithSource:src options:nil error:&err];
            if (err) {
                std::fprintf(stderr, "MSL compile diagnostic: %s\n", err.localizedDescription.UTF8String);
            }
            assert(lib != nil);
            assert(err == nil); // Zero warnings allowed on Apple Silicon MSL compiler
            assert([lib newFunctionWithName:@"missile_vfx_vs"] != nil);
            assert([lib newFunctionWithName:@"missile_vfx_fs"] != nil);
        }

        constexpr NSUInteger W = 320u, H = 180u;
        const float aspect = float(W) / float(H);
        const simd_float4 vp = simd_make_float4(0.f, 0.f, float(W), float(H));
        const simd_float4x4 proj = perspectiveStandardZ(aspect);

        MTLTextureDescriptor *cd = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                                                      width:W
                                                                                     height:H
                                                                                  mipmapped:NO];
        cd.storageMode = MTLStorageModeShared;
        cd.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;

        MTLTextureDescriptor *zd = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatDepth32Float
                                                                                      width:W
                                                                                     height:H
                                                                                  mipmapped:NO];
        zd.storageMode = MTLStorageModePrivate;
        zd.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;

        id<MTLTexture> color = [device newTextureWithDescriptor:cd];
        id<MTLTexture> depth = [device newTextureWithDescriptor:zd];
        assert(color && depth);

        apogee::metal::MissileVfxRenderer renderer;
        assert(renderer.prepare(device, MTLPixelFormatRGBA8Unorm, MTLPixelFormatDepth32Float, 1u));
        assert(renderer.smokeAtlas() != nil);
        assert(renderer.smokeAtlas().width == 256u && renderer.smokeAtlas().height == 256u);

        // Verify procedural 8x8 smoke atlas is valid premultiplied RGBA8 with clean tile borders
        {
            std::vector<uint8_t> atlasBytes(256u * 256u * 4u);
            [renderer.smokeAtlas() getBytes:atlasBytes.data()
                                bytesPerRow:256u * 4u
                                 fromRegion:MTLRegionMake2D(0u, 0u, 256u, 256u)
                                mipmapLevel:0u];
            std::size_t opaqueCoreTexels = 0u;
            for (std::size_t i = 0u; i < atlasBytes.size(); i += 4u) {
                assert(atlasBytes[i + 0u] <= atlasBytes[i + 3u]);
                assert(atlasBytes[i + 1u] <= atlasBytes[i + 3u]);
                assert(atlasBytes[i + 2u] <= atlasBytes[i + 3u]);
                if (atlasBytes[i + 3u] > 96u) ++opaqueCoreTexels;
            }
            assert(opaqueCoreTexels > 8000u);
        }

        // =========================================================================
        // MODE 0: Smoke / Steam / WaterSplash 8x8 Atlas (None & Back + Fade + Tint)
        // =========================================================================
        {
            const simd_float3 eye = simd_make_float3(0.f, 12.f, 42.f);
            const simd_float4x4 view = lookAt(eye, simd_make_float3(0.f, 8.f, 0.f));

            apogee::vfx::MissileTrailVfx smokeVfx;
            smokeVfx.beginFrame(0.016f);
            smokeVfx.emitSegment({-10.f, 8.f, 0.f}, {10.f, 8.f, 0.f}, 0.08f, apogee::vfx::VfxType::Kinzhal);
            smokeVfx.beginFrame(0.20f);
            const auto earlyFrame = smokeVfx.buildFrameSprites({eye.x, eye.y, eye.z});
            assert(earlyFrame.spriteCount > 0u);

            const FrameStats smokeNone = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                     earlyFrame, MTLCullModeNone);
            const FrameStats smokeBack = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                     earlyFrame, MTLCullModeBack);
            assert(smokeNone.activeMass > 2.0 && smokeBack.activeMass > 2.0);
            assert(meanAbsDelta(smokeNone, smokeBack) < 0.05);

            // Advance to mid-age (3.6s) and late age (6.0s): monotonic alpha fade
            for (int k = 0; k < 17; ++k) smokeVfx.beginFrame(0.20f);
            const auto midFrame = smokeVfx.buildFrameSprites({eye.x, eye.y, eye.z});
            const FrameStats smokeMid = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                    midFrame, MTLCullModeBack);
            for (int k = 0; k < 12; ++k) smokeVfx.beginFrame(0.20f);
            const auto lateFrame = smokeVfx.buildFrameSprites({eye.x, eye.y, eye.z});
            const FrameStats smokeLate = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                     lateFrame, MTLCullModeBack);
            // Puff expands as it ages while per-pixel alpha fades monotonically, then late mass collapses.
            assert(smokeNone.peakLuma > smokeMid.peakLuma && smokeMid.peakLuma > smokeLate.peakLuma);
            assert(smokeNone.activeMass > smokeLate.activeMass * 1.5);

            // Water splash vs smoke chrominance
            apogee::vfx::MissileTrailVfx splashVfx;
            splashVfx.beginFrame(0.016f);
            splashVfx.waterSplash({0.f, 2.f, 0.f}, {0.f, -0.9f, 0.3f}, 2.4f);
            splashVfx.beginFrame(0.12f);
            const auto splashFrame = splashVfx.buildFrameSprites({eye.x, eye.y, eye.z});
            assert(splashFrame.spriteCount > 0u);
            const FrameStats splashStats = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                       splashFrame, MTLCullModeBack);
            assert(splashStats.activeMass > 2.0);
            // Smoke is warm grey {0.91, 0.88, 0.82}, splash is cool blue-white {0.90, 0.96, 1.0}
            assert(smokeNone.warmRB() > 1.0 && splashStats.warmRB() < -0.5);

            std::printf("Mode 0 (Smoke/Splash): earlyMass=%.2f midMass=%.2f lateMass=%.2f smoke(exR-exB)=%+.2f splash(exR-exB)=%+.2f cullMAD=%.4f\n",
                        smokeNone.activeMass, smokeMid.activeMass, smokeLate.activeMass,
                        smokeNone.warmRB(), splashStats.warmRB(), meanAbsDelta(smokeNone, smokeBack));
        }

        // =========================================================================
        // MODE 1: 2D Oblique Plume, Rear Throat Glow, & 3-Plane Finned Ribbon
        // =========================================================================
        {
            const simd_float3 sideEye = simd_make_float3(0.f, 0.f, 26.f);
            const simd_float4x4 sideView = lookAt(sideEye, simd_make_float3(0.f, 0.f, 0.f));

            apogee::vfx::Sprite plume2d{};
            plume2d.positionSize = {0.f, 0.f, 0.f, 2.2f};
            plume2d.axisLength = {1.f, 0.f, 0.f, 9.0f};
            plume2d.params = {0.95f, 1.0f, 1.0f, 0.35f};
            plume2d.color = {1.0f, 0.35f, 0.05f, 0.95f};
            plume2d.bend = {0.f, 0.f, 0.f, 2.4f};

            const FrameStats p1None = renderBatch(device, queue, renderer, color, depth, sideView, proj, vp,
                                                  &plume2d, 1u, 0u, MTLCullModeNone);
            const FrameStats p1Back = renderBatch(device, queue, renderer, color, depth, sideView, proj, vp,
                                                  &plume2d, 1u, 0u, MTLCullModeBack);
            assert(p1None.activeMass > 2.0 && p1Back.activeMass > 2.0);
            assert(meanAbsDelta(p1None, p1Back) < 0.05);

            // Nozzle rear throat glow (params.y == 2.0) viewed looking directly into -axis
            const simd_float3 rearEye = simd_make_float3(0.f, 0.f, -14.f);
            const simd_float4x4 rearView = lookAt(rearEye, simd_make_float3(0.f, 0.f, 0.f));
            apogee::vfx::Sprite throat{};
            throat.positionSize = {0.f, 0.f, 0.f, 2.4f};
            throat.axisLength = {0.f, 0.f, 1.f, 2.4f};
            throat.params = {0.9f, 2.0f, 1.0f, 0.25f};
            throat.color = {1.0f, 0.55f, 0.12f, 0.95f};
            throat.bend = {0.f, 0.f, 0.f, 2.5f};

            const FrameStats thNone = renderBatch(device, queue, renderer, color, depth, rearView, proj, vp,
                                                  &throat, 1u, 0u, MTLCullModeNone);
            const FrameStats thBack = renderBatch(device, queue, renderer, color, depth, rearView, proj, vp,
                                                  &throat, 1u, 0u, MTLCullModeBack);
            assert(thNone.activeMass > 2.0 && thBack.activeMass > 2.0);
            assert(meanAbsDelta(thNone, thBack) < 0.05);

            // 3-plane finned ribbon (params.y == 10, 11, 12)
            apogee::vfx::Sprite fins[3]{};
            for (int f = 0; f < 3; ++f) {
                fins[f] = plume2d;
                fins[f].params.y = 10.0f + float(f);
            }
            const FrameStats finNone = renderBatch(device, queue, renderer, color, depth, sideView, proj, vp,
                                                   fins, 3u, 0u, MTLCullModeNone);
            const FrameStats finBack = renderBatch(device, queue, renderer, color, depth, sideView, proj, vp,
                                                   fins, 3u, 0u, MTLCullModeBack);
            assert(finNone.activeMass > 2.0 && finBack.activeMass > 2.0);
            assert(meanAbsDelta(finNone, finBack) < 0.05);

            std::printf("Mode 1 (2D/Throat/Fin): plumeMass=%.2f throatMass=%.2f finMass=%.2f cullMAD=%.4f\n",
                        p1Back.activeMass, thBack.activeMass, finBack.activeMass, meanAbsDelta(finNone, finBack));
        }

        // =========================================================================
        // MODE 2: Launch / Ignition / Contact Flash (None & Back + Warm Core + Decay)
        // =========================================================================
        {
            const simd_float3 eye = simd_make_float3(0.f, 0.f, 24.f);
            const simd_float4x4 view = lookAt(eye, simd_make_float3(0.f, 0.f, 0.f));

            apogee::vfx::MissileTrailVfx flashVfx;
            flashVfx.beginFrame(0.016f);
            flashVfx.burstFlash({0.f, 0.f, 0.f}, apogee::vfx::VfxType::Kinzhal);
            flashVfx.beginFrame(0.05f);
            const auto earlyFlash = flashVfx.buildFrameSprites({eye.x, eye.y, eye.z});
            assert(earlyFlash.spriteCount == 1u);

            const FrameStats fEarlyNone = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                      earlyFlash, MTLCullModeNone);
            const FrameStats fEarlyBack = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                      earlyFlash, MTLCullModeBack);
            assert(fEarlyNone.activeMass > 4.0 && fEarlyBack.activeMass > 4.0);
            assert(fEarlyNone.peakLuma > 100.0);
            assert(fEarlyNone.exR > fEarlyNone.exG && fEarlyNone.exG > fEarlyNone.exB);
            assert(meanAbsDelta(fEarlyNone, fEarlyBack) < 0.05);

            flashVfx.beginFrame(0.30f); // total age 0.35s (expanded but dimmed core)
            const auto midFlash = flashVfx.buildFrameSprites({eye.x, eye.y, eye.z});
            assert(midFlash.spriteCount == 1u);
            const FrameStats fMidBack = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                    midFlash, MTLCullModeBack);
            assert(fEarlyBack.peakLuma > fMidBack.peakLuma * 2.0);

            flashVfx.beginFrame(0.07f); // total age 0.42s (near extinction)
            const auto lateFlash = flashVfx.buildFrameSprites({eye.x, eye.y, eye.z});
            assert(lateFlash.spriteCount == 1u);
            const FrameStats fLateBack = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                     lateFlash, MTLCullModeBack);
            assert(fMidBack.peakLuma > fLateBack.peakLuma * 1.5);
            assert(fEarlyBack.activeMass > fLateBack.activeMass);

            std::printf("Mode 2 (Flash): peak(0.05s)=%.1f peak(0.35s)=%.1f peak(0.42s)=%.1f exRGB=(%.1f,%.1f,%.1f) cullMAD=%.4f\n",
                        fEarlyBack.peakLuma, fMidBack.peakLuma, fLateBack.peakLuma,
                        fEarlyBack.exR, fEarlyBack.exG, fEarlyBack.exB, meanAbsDelta(fEarlyNone, fEarlyBack));
        }

        // =========================================================================
        // MODE 3: Distant Reentry Streak @ 2500 m (Pixel-Floor Boost, None & Back)
        // =========================================================================
        {
            const simd_float3 eye = simd_make_float3(0.f, 0.f, 2500.f);
            const simd_float4x4 view = lookAt(eye, simd_make_float3(0.f, 0.f, 0.f));

            apogee::vfx::Sprite streak{};
            streak.positionSize = {0.f, 0.f, 0.f, 1.2f};
            streak.axisLength = {0.7071f, -0.7071f, 0.f, 5.5f};
            streak.params = {0.55f, 0.90f, 3.0f, 0.85f};
            streak.color = {1.0f, 0.58f, 0.16f, 0.92f};
            streak.bend = {0.f, 0.f, 0.f, 10.0f};

            const FrameStats stNone = renderBatch(device, queue, renderer, color, depth, view, proj, vp,
                                                  &streak, 1u, 0u, MTLCullModeNone);
            const FrameStats stBack = renderBatch(device, queue, renderer, color, depth, view, proj, vp,
                                                  &streak, 1u, 0u, MTLCullModeBack);
            std::printf("Mode 3 (Streak @2500m): nonePx=%zu backPx=%zu mass=%.4f peak=%.1f cullMAD=%.4f\n",
                        stNone.activePixels, stBack.activePixels, stBack.activeMass, stBack.peakLuma,
                        meanAbsDelta(stNone, stBack));
            assert(stNone.activeMass > 0.005 && stBack.activeMass > 0.005);
            assert(stNone.activePixels >= 4u && stBack.activePixels >= 4u);
            assert(stNone.peakLuma > 40.0);
            assert(meanAbsDelta(stNone, stBack) < 0.05);
        }

        // =========================================================================
        // MODE 4: 3D Prandtl-Glauert Mach Vapor Cone (Mach Sweep + Axial +Z/-Z Caps!)
        // =========================================================================
        {
            const simd_float3 sideEye = simd_make_float3(9.0f, 3.0f, 7.0f);
            const simd_float4x4 sideView = lookAt(sideEye, simd_make_float3(0.f, 0.f, -3.5f));

            apogee::vfx::MissileTrailVfx v102, v125;
            v102.beginFrame(0.016f);
            v102.motor({0.f, 0.f, 0.f}, {0.f, 0.f, 1.f}, apogee::vfx::VfxType::ShockCone,
                       347.f, 0.05f, 1u, 1u, {}, 347.f, 1.0f, 0.75f, 50.f);
            const auto f102 = v102.buildFrameSprites({sideEye.x, sideEye.y, sideEye.z});
            assert(f102.volumeCount == 1u);

            v125.beginFrame(0.016f);
            v125.motor({0.f, 0.f, 0.f}, {0.f, 0.f, 1.f}, apogee::vfx::VfxType::ShockCone,
                       425.f, 0.05f, 1u, 1u, {}, 425.f, 1.0f, 0.75f, 50.f);
            const auto f125 = v125.buildFrameSprites({sideEye.x, sideEye.y, sideEye.z});
            assert(f125.volumeCount == 1u);

            const FrameStats m102None = renderFrame(device, queue, renderer, color, depth, sideView, proj, vp,
                                                    f102, MTLCullModeNone);
            const FrameStats m102Back = renderFrame(device, queue, renderer, color, depth, sideView, proj, vp,
                                                    f102, MTLCullModeBack);
            const FrameStats m125Back = renderFrame(device, queue, renderer, color, depth, sideView, proj, vp,
                                                    f125, MTLCullModeBack);

            assert(m102None.activeMass > 0.5 && m102Back.activeMass > 0.5);
            assert(m102Back.exB >= m102Back.exR); // Cool blue-white Prandtl-Glauert vapor
            assert(meanAbsDelta(m102None, m102Back) < 0.05);
            const double machSweepMad = meanAbsDelta(m102Back, m125Back);
            assert(machSweepMad > 0.5);

            // Direct axial +Z nose-on view AND -Z tail-on view under MTLCullModeBack:
            // Strictly proves boxPos[36] +Z/-Z face winding + right-handed basis never drop caps!
            const simd_float3 posZEye = simd_make_float3(0.f, 0.f, 12.f);
            const simd_float4x4 posZView = lookAt(posZEye, simd_make_float3(0.f, 0.f, -3.5f));
            const FrameStats capPosZNone = renderFrame(device, queue, renderer, color, depth, posZView, proj, vp,
                                                       f102, MTLCullModeNone);
            const FrameStats capPosZBack = renderFrame(device, queue, renderer, color, depth, posZView, proj, vp,
                                                       f102, MTLCullModeBack);
            assert(capPosZNone.activeMass > 0.5 && capPosZBack.activeMass > 0.5);
            assert(meanAbsDelta(capPosZNone, capPosZBack) < 0.05);

            const simd_float3 negZEye = simd_make_float3(0.f, 0.f, -18.f);
            const simd_float4x4 negZView = lookAt(negZEye, simd_make_float3(0.f, 0.f, -3.5f));
            const FrameStats capNegZNone = renderFrame(device, queue, renderer, color, depth, negZView, proj, vp,
                                                       f102, MTLCullModeNone);
            const FrameStats capNegZBack = renderFrame(device, queue, renderer, color, depth, negZView, proj, vp,
                                                       f102, MTLCullModeBack);
            assert(capNegZNone.activeMass > 0.5 && capNegZBack.activeMass > 0.5);
            assert(meanAbsDelta(capNegZNone, capNegZBack) < 0.05);

            std::printf("Mode 4 (MachCone): M1.02 mass=%.2f ex(B-R)=%+.2f MAD(1.02,1.25)=%.2f cap+Z=%.2f(d=%.4f) cap-Z=%.2f(d=%.4f)\n",
                        m102Back.activeMass, m102Back.exB - m102Back.exR, machSweepMad,
                        capPosZBack.activeMass, meanAbsDelta(capPosZNone, capPosZBack),
                        capNegZBack.activeMass, meanAbsDelta(capNegZNone, capNegZBack));
        }

        // =========================================================================
        // MODE 5A: 3D Rocket Exhaust Plume (Kinzhal vs Kalibr, 50m vs 18km Flare,
        //          High-G Bend Centroid Shift, & Axial Cap Backface-Cull Proof)
        // =========================================================================
        {
            // Missile pointing along +X from tail at origin -> plume extends along -X (-28m..0m)
            const simd_float3 sideEye = simd_make_float3(-14.f, 0.f, 22.f);
            const simd_float4x4 sideView = lookAt(sideEye, simd_make_float3(-14.f, 0.f, 0.f));

            apogee::vfx::MissileTrailVfx kinSea, kinHigh, kalSea, kinBent;
            kinSea.beginFrame(0.016f);
            kinSea.motor({0.f, 0.f, 0.f}, {1.f, 0.f, 0.f}, apogee::vfx::VfxType::Kinzhal,
                         0.45f, 1.0f, 1u, 11u, {0.f, 0.f, 0.f}, 1400.f, 1.0f, 0.6f, 50.f);
            const auto fKinSea = kinSea.buildFrameSprites({sideEye.x, sideEye.y, sideEye.z});
            assert(fKinSea.volumeCount == 1u);

            kalSea.beginFrame(0.016f);
            kalSea.motor({0.f, 0.f, 0.f}, {1.f, 0.f, 0.f}, apogee::vfx::VfxType::Kalibr,
                         0.45f, 1.0f, 1u, 11u, {0.f, 0.f, 0.f}, 900.f, 1.0f, 0.5f, 50.f);
            const auto fKalSea = kalSea.buildFrameSprites({sideEye.x, sideEye.y, sideEye.z});
            assert(fKalSea.volumeCount == 1u);

            const FrameStats kinSeaNone = renderFrame(device, queue, renderer, color, depth, sideView, proj, vp,
                                                      fKinSea, MTLCullModeNone);
            const FrameStats kinSeaBack = renderFrame(device, queue, renderer, color, depth, sideView, proj, vp,
                                                      fKinSea, MTLCullModeBack);
            const FrameStats kalSeaBack = renderFrame(device, queue, renderer, color, depth, sideView, proj, vp,
                                                      fKalSea, MTLCullModeBack);

            assert(kinSeaNone.activeMass > 4.0 && kinSeaBack.activeMass > 4.0);
            assert(meanAbsDelta(kinSeaNone, kinSeaBack) < 0.05);
            assert(kinSeaBack.exR > kinSeaBack.exB + 15.0); // Kinzhal: warm amber-gold
            assert(kalSeaBack.exB > kalSeaBack.exR + 10.0); // Kalibr: blue jet

            // Direct tail-on axial -Z cap check on Kinzhal exhaust under MTLCullModeBack
            const simd_float3 tailEye = simd_make_float3(-31.f, 0.f, 0.f);
            const simd_float4x4 tailView = lookAt(tailEye, simd_make_float3(-14.f, 0.f, 0.f));
            const FrameStats tailNone = renderFrame(device, queue, renderer, color, depth, tailView, proj, vp,
                                                    fKinSea, MTLCullModeNone);
            const FrameStats tailBack = renderFrame(device, queue, renderer, color, depth, tailView, proj, vp,
                                                    fKinSea, MTLCullModeBack);
            assert(tailNone.activeMass > 1.0 && tailBack.activeMass > 1.0);
            assert(meanAbsDelta(tailNone, tailBack) < 0.05);

            // Altitude-dependent plume under-expansion: 50 m sea level vs 18,000 m stratosphere.
            kinHigh.beginFrame(0.016f);
            kinHigh.motor({0.f, 0.f, 0.f}, {1.f, 0.f, 0.f}, apogee::vfx::VfxType::Kinzhal,
                          0.45f, 1.0f, 1u, 11u, {0.f, 0.f, 0.f}, 1400.f, 1.0f, 0.6f, 18000.f);
            auto fKinHigh = kinHigh.buildFrameSprites({sideEye.x, sideEye.y, sideEye.z});
            assert(fKinHigh.volumeCount == 1u);

            // Verify end-to-end C++ missile_vfx.hpp altitude packing into params.y & boxWidth:
            // altRatio(18000m) = 1 - exp(-18000/8500) ~= 0.8797 -> params.y ~= 1.396, boxWidth ~2x wider.
            assert(fKinSea.sprites[0].params.y >= 1.0f && fKinSea.sprites[0].params.y < 1.05f);
            assert(fKinHigh.sprites[0].params.y > 1.35f && fKinHigh.sprites[0].params.y < 1.50f);
            assert(fKinHigh.sprites[0].positionSize.w > fKinSea.sprites[0].positionSize.w * 1.8f);

            const FrameStats kinHighBack = renderFrame(device, queue, renderer, color, depth, sideView, proj, vp,
                                                       fKinHigh, MTLCullModeBack);
            const double altFlareMad = meanAbsDelta(kinSeaBack, kinHighBack);
            assert(altFlareMad > 1.0);
            assert(kinHighBack.spreadY > kinSeaBack.spreadY * 1.25); // Stratospheric bell visibly flares wider!

            // Also verify shader-only underExpand bell flare even on equal boxWidth
            apogee::vfx::Sprite sameBoxSea = fKinSea.sprites[0];
            sameBoxSea.params.y = 1.0f;
            apogee::vfx::Sprite sameBoxStrat = sameBoxSea;
            sameBoxStrat.params.y = 1.40f;
            const FrameStats sbSeaVol = renderBatch(device, queue, renderer, color, depth, sideView, proj, vp,
                                                    &sameBoxSea, 0u, 1u, MTLCullModeBack);
            const FrameStats sbStratVol = renderBatch(device, queue, renderer, color, depth, sideView, proj, vp,
                                                      &sameBoxStrat, 0u, 1u, MTLCullModeBack);
            assert(meanAbsDelta(sbSeaVol, sbStratVol) > 1.0);
            assert(sbStratVol.spreadY > sbSeaVol.spreadY * 1.15);

            // High-G lateral plume bend: missile pointing along +Z, viewed from top-behind, bend along +X.
            const simd_float3 bendEye = simd_make_float3(0.f, 20.f, -14.f);
            const simd_float4x4 bendView = lookAt(bendEye, simd_make_float3(0.f, 0.f, -14.f),
                                                  simd_make_float3(0.f, 0.f, 1.f));
            apogee::vfx::MissileTrailVfx kinStraight;
            kinStraight.beginFrame(0.016f);
            kinStraight.motor({0.f, 0.f, 0.f}, {0.f, 0.f, 1.f}, apogee::vfx::VfxType::Kinzhal,
                              0.45f, 1.0f, 1u, 11u, {0.f, 0.f, 0.f}, 1400.f, 1.0f, 0.6f, 50.f);
            const auto fStraight = kinStraight.buildFrameSprites({bendEye.x, bendEye.y, bendEye.z});

            kinBent.beginFrame(0.016f);
            kinBent.motor({0.f, 0.f, 0.f}, {0.f, 0.f, 1.f}, apogee::vfx::VfxType::Kinzhal,
                          0.45f, 1.0f, 1u, 11u, {0.42f, 0.f, 0.f}, 1400.f, 1.0f, 0.6f, 50.f);
            const auto fBent = kinBent.buildFrameSprites({bendEye.x, bendEye.y, bendEye.z});

            const FrameStats straightStats = renderFrame(device, queue, renderer, color, depth, bendView, proj, vp,
                                                         fStraight, MTLCullModeBack);
            const FrameStats bentStats = renderFrame(device, queue, renderer, color, depth, bendView, proj, vp,
                                                     fBent, MTLCullModeBack);
            const double bendShiftPx = std::abs(bentStats.cx - straightStats.cx);
            assert(bendShiftPx > 1.0);

            std::printf("Mode 5A (Exhaust): Kinzhal(exR-exB)=%+.2f Kalibr(exB-exR)=%+.2f alt50->18km MAD=%.2f spreadY=%.2f->%.2f bend|dCx|=%.2fpx tailCapMAD=%.4f\n",
                        kinSeaBack.warmRB(), kalSeaBack.exB - kalSeaBack.exR,
                        altFlareMad, kinSeaBack.spreadY, kinHighBack.spreadY,
                        bendShiftPx, meanAbsDelta(tailNone, tailBack));
        }

        // =========================================================================
        // MODE 5B: PAC-3 Lateral ACM Divert Thruster (Axis Orientation, None & Back)
        // =========================================================================
        {
            const simd_float3 eye = simd_make_float3(0.f, 0.f, 6.5f);
            const simd_float4x4 view = lookAt(eye, simd_make_float3(0.f, 0.f, 0.f));

            apogee::vfx::MissileTrailVfx divPos, divNeg;
            divPos.beginFrame(0.016f);
            divPos.divert({0.f, 0.f, 0.f}, {1.f, 0.f, 0.f}, 0.90f, 0.25f);
            const auto fDivPos = divPos.buildFrameSprites({eye.x, eye.y, eye.z});
            assert(fDivPos.volumeCount == 1u);

            divNeg.beginFrame(0.016f);
            divNeg.divert({0.f, 0.f, 0.f}, {-1.f, 0.f, 0.f}, 0.90f, 0.25f);
            const auto fDivNeg = divNeg.buildFrameSprites({eye.x, eye.y, eye.z});
            assert(fDivNeg.volumeCount == 1u);

            const FrameStats dPosNone = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                    fDivPos, MTLCullModeNone);
            const FrameStats dPosBack = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                    fDivPos, MTLCullModeBack);
            const FrameStats dNegBack = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                    fDivNeg, MTLCullModeBack);

            assert(dPosNone.activeMass > 2.0 && dPosBack.activeMass > 2.0 && dNegBack.activeMass > 2.0);
            assert(dPosBack.exR > dPosBack.exB + 10.0);
            assert(meanAbsDelta(dPosNone, dPosBack) < 0.05);
            // Exhaust along +X displaces centroid to screen-right (> W/2); along -X to screen-left (< W/2)
            assert(dPosBack.cx > double(W) * 0.5 + 8.0);
            assert(dNegBack.cx < double(W) * 0.5 - 8.0);

            std::printf("Mode 5B (PAC-3 Divert): +X cx=%.1f -X cx=%.1f (mid=%.1f) mass=%.2f cullMAD=%.4f\n",
                        dPosBack.cx, dNegBack.cx, double(W) * 0.5, dPosBack.activeMass, meanAbsDelta(dPosNone, dPosBack));
        }

        // =========================================================================
        // MODE 6: Detached Bow-Shock Reentry Plasma (Heat Ramp, Axial Cap, eyeInside!)
        // =========================================================================
        {
            const simd_float3 sideEye = simd_make_float3(18.f, 4.f, 10.f);
            const simd_float4x4 sideView = lookAt(sideEye, simd_make_float3(0.f, 0.f, -5.f));

            apogee::vfx::MissileTrailVfx reLow, reHigh;
            reLow.beginFrame(0.016f);
            reLow.reentry({0.f, 0.f, 0.f}, {0.f, 0.f, 1.f}, 3200.f, 0.25f, 1u, 99u, 14.f, 1.2f);
            const auto fReLow = reLow.buildFrameSprites({sideEye.x, sideEye.y, sideEye.z});
            assert(fReLow.volumeCount == 1u);

            reHigh.beginFrame(0.016f);
            reHigh.reentry({0.f, 0.f, 0.f}, {0.f, 0.f, 1.f}, 3600.f, 0.95f, 1u, 99u, 14.f, 1.2f);
            const auto fReHigh = reHigh.buildFrameSprites({sideEye.x, sideEye.y, sideEye.z});
            assert(fReHigh.volumeCount == 1u);

            const FrameStats lowBack = renderFrame(device, queue, renderer, color, depth, sideView, proj, vp,
                                                   fReLow, MTLCullModeBack);
            const FrameStats highNone = renderFrame(device, queue, renderer, color, depth, sideView, proj, vp,
                                                    fReHigh, MTLCullModeNone);
            const FrameStats highBack = renderFrame(device, queue, renderer, color, depth, sideView, proj, vp,
                                                    fReHigh, MTLCullModeBack);

            assert(highNone.activeMass > 5.0 && highBack.activeMass > 5.0);
            assert(highBack.luma > lowBack.luma * 1.5);
            assert(meanAbsDelta(highNone, highBack) < 0.05);

            // Direct nose-on +Z axial cap view under MTLCullModeBack
            const simd_float3 noseEye = simd_make_float3(0.f, 0.f, 22.f);
            const simd_float4x4 noseView = lookAt(noseEye, simd_make_float3(0.f, 0.f, -5.f));
            const FrameStats noseNone = renderFrame(device, queue, renderer, color, depth, noseView, proj, vp,
                                                    fReHigh, MTLCullModeNone);
            const FrameStats noseBack = renderFrame(device, queue, renderer, color, depth, noseView, proj, vp,
                                                    fReHigh, MTLCullModeBack);
            assert(noseNone.activeMass > 2.0 && noseBack.activeMass > 2.0);
            assert(meanAbsDelta(noseNone, noseBack) < 0.05);

            // eyeInside branch: camera strictly INSIDE the reentry plasma bounding box!
            const auto &box = fReHigh.sprites[0];
            const simd_float3 insideEye = simd_make_float3(box.positionSize.x,
                                                           box.positionSize.y,
                                                           box.positionSize.z - box.axisLength.w * 0.45f);
            const simd_float3 insideTarget = simd_make_float3(box.positionSize.x,
                                                              box.positionSize.y,
                                                              box.positionSize.z + box.axisLength.w * 0.8f);
            const simd_float4x4 insideView = lookAt(insideEye, insideTarget);
            const FrameStats insideStats = renderFrame(device, queue, renderer, color, depth, insideView, proj, vp,
                                                       fReHigh, MTLCullModeNone);
            assert(insideStats.activeMass > 1.0 && insideStats.activePixels > 100u);

            std::printf("Mode 6 (Reentry): luma(0.25)=%.2f luma(0.95)=%.2f noseCapMAD=%.4f eyeInsideMass=%.2f (px=%zu)\n",
                        lowBack.luma, highBack.luma, meanAbsDelta(noseNone, noseBack),
                        insideStats.activeMass, insideStats.activePixels);
        }

        // =========================================================================
        // MIXED FRAME + REVERSE-Z PARITY + DEGENERATE/NaN FIREWALL ON RGBA16Float
        // =========================================================================
        {
            const simd_float3 eye = simd_make_float3(0.f, 8.f, 26.f);
            const simd_float4x4 view = lookAt(eye, simd_make_float3(0.f, 6.f, 0.f));

            apogee::vfx::MissileTrailVfx mixed;
            mixed.beginFrame(0.016f);
            mixed.emitSegment({-12.f, 6.f, 0.f}, {12.f, 6.f, 0.f}, 0.08f, apogee::vfx::VfxType::Patriot);
            mixed.burstFlash({0.f, 6.f, 0.f}, apogee::vfx::VfxType::Kalibr);
            mixed.beginFrame(0.08f);
            mixed.motor({4.f, 6.f, 0.f}, {1.f, 0.f, 0.f}, apogee::vfx::VfxType::Patriot,
                        0.4f, 1.0f, 1u, 7u, {}, 1200.f, 1.0f, 0.42f, 200.f);
            mixed.divert({6.f, 6.f, 0.f}, {0.f, 1.f, 0.f}, 0.85f, 0.2f);
            const auto mixedFrame = mixed.buildFrameSprites({eye.x, eye.y, eye.z});
            assert(mixedFrame.spriteCount > 0u && mixedFrame.volumeCount >= 2u);

            const FrameStats stdZ = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                mixedFrame, MTLCullModeNone, 1.0);
            const simd_float4x4 revProj = perspectiveReverseZ(aspect);
            const FrameStats revZ = renderFrame(device, queue, renderer, color, depth, view, revProj, vp,
                                                mixedFrame, MTLCullModeNone, 0.0);
            assert(stdZ.activeMass > 4.0 && revZ.activeMass > 4.0);
            assert(meanAbsDelta(stdZ, revZ) < 0.25);

            // Depth occlusion test: clear depth to near plane (0.0 in std-Z) -> all VFX behind must be occluded
            const FrameStats occluded = renderFrame(device, queue, renderer, color, depth, view, proj, vp,
                                                    mixedFrame, MTLCullModeNone, 0.0);
            assert(occluded.activeMass < 0.01);

            // RGBA16Float HDR NaN/Inf firewall with degenerate & NaN-poisoned sprites alongside a valid plume
            MTLTextureDescriptor *hdrDesc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA16Float
                                                                                               width:W
                                                                                              height:H
                                                                                           mipmapped:NO];
            hdrDesc.storageMode = MTLStorageModeShared;
            hdrDesc.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
            id<MTLTexture> hdrTex = [device newTextureWithDescriptor:hdrDesc];
            assert(hdrTex != nil);

            const float qnan = std::numeric_limits<float>::quiet_NaN();
            const float pinf = std::numeric_limits<float>::infinity();

            // 2 billboards (degenerate zero-axis + NaN-poisoned) + 3 volumes (zero-axis + NaN-poisoned + valid plume)
            std::vector<apogee::vfx::Sprite> stress;
            // Billboard 0: zero-length axis
            stress.push_back({{0.f, 0.f, 0.f, 4.f}, {0.f, 0.f, 0.f, 6.f}, {0.5f, 1.0f, 1.0f, 0.2f}, {1.f, 0.4f, 0.1f, 0.9f}, {0.f, 0.f, 0.f, 2.f}});
            // Billboard 1: NaN/Inf poisoned
            stress.push_back({{qnan, 0.f, 0.f, 4.f}, {0.f, pinf, 0.f, 4.f}, {qnan, 1.f, 2.f, 0.f}, {qnan, pinf, 0.f, 1.f}, {}});
            // Volume 0: zero-length axisLength = {0,0,0,1}
            stress.push_back({{0.f, 0.f, 0.f, 3.f}, {0.f, 0.f, 0.f, 8.f}, {0.9f, 1.0f, 5.0f, 0.3f}, {1.f, 0.4f, 0.1f, 0.9f}, {0.f, 0.f, 0.f, 2.f}});
            // Volume 1: NaN/Inf poisoned
            stress.push_back({{0.f, qnan, 0.f, 3.f}, {qnan, 0.f, 0.f, 8.f}, {0.9f, qnan, 6.0f, 0.3f}, {1.f, 0.5f, 0.2f, 0.9f}, {qnan, 0.f, 0.f, pinf}});
            // Volume 2: Valid bright Kinzhal plume
            stress.push_back({{0.f, 0.f, 0.f, 2.4f}, {1.f, 0.f, 0.f, 12.f}, {0.95f, 1.0f, 5.0f, 0.4f}, {1.f, 0.35f, 0.05f, 0.95f}, {0.f, 0.f, 0.f, 3.0f}});

            id<MTLCommandBuffer> cmd = [queue commandBuffer];
            clearTarget(cmd, hdrTex, depth, 0.0, 0.0, 0.0, 1.0);
            apogee::metal::RenderOptions hdrOpts{};
            hdrOpts.cullMode = MTLCullModeNone;
            const bool ok = renderer.encode(device, cmd, hdrTex, depth, view, proj, vp,
                                            stress.data(), 2u, 3u, hdrOpts);
            assert(ok);
            [cmd commit];
            [cmd waitUntilCompleted];
            assert(cmd.status == MTLCommandBufferStatusCompleted);

            // Inspect EVERY IEEE-754 half-float (fp16) channel: exponent == 0x1F (0x7c00) means NaN or +/-Inf!
            std::vector<uint16_t> fp16(W * H * 4u);
            [hdrTex getBytes:fp16.data()
                 bytesPerRow:W * 8u
                  fromRegion:MTLRegionMake2D(0u, 0u, W, H)
                 mipmapLevel:0u];
            std::size_t nonFiniteHalfs = 0u;
            std::size_t litPixels = 0u;
            for (std::size_t p = 0u; p < W * H; ++p) {
                bool pixelLit = false;
                for (std::size_t c = 0u; c < 4u; ++c) {
                    const uint16_t hbits = fp16[p * 4u + c];
                    if ((hbits & 0x7c00u) == 0x7c00u) {
                        ++nonFiniteHalfs;
                    }
                    if (c < 3u && (hbits & 0x7fffu) > 0x2800u) { // > ~0.03125 linear
                        pixelLit = true;
                    }
                }
                if (pixelLit) ++litPixels;
            }
            assert(nonFiniteHalfs == 0u);
            assert(litPixels > 100u);

            std::printf("Mixed/Depth/HDR-NaN: stdZ=%.2f revZ=%.2f (MAD=%.4f) occluded=%.4f fp16NonFinite=%zu hdrLitPx=%zu\n",
                        stdZ.activeMass, revZ.activeMass, meanAbsDelta(stdZ, revZ),
                        occluded.activeMass, nonFiniteHalfs, litPixels);
        }

        std::printf("All Apogee Metal GPU shader & renderer tests passed.\n");
    }
    return 0;
}
