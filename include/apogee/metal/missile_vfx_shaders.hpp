#pragma once

// Portable Metal Shading Language (MSL) source for Apogee missile VFX.
// Zero Apple framework headers required — compile this string at runtime on macOS/iOS via
// [device newLibraryWithSource:[NSString stringWithUTF8String:apogee::metal::missileVfxMSL] ...]
//
// Rendering modes (encoded in Sprite::params.z):
//  - params.z < 0.5: Smoothly cross-faded 8x8 premultiplied wispy smoke & splash atlas sprites.
//  - params.z == 1:  2D oblique-shock X-diamond plume fallback / rear throat glow / 3-plane ribbon.
//  - params.z == 2:  Launch / ignition / contact flash billboard.
//  - params.z == 3:  Distant reentry streak billboard with screen-space pixel-floor boost.
//  - params.z == 4:  3D raymarched Fresnel Prandtl-Glauert Mach vapor cone (unit box).
//  - params.z == 5:  3D raymarched rocket exhaust plume (standing X-diamond cells, altitude-driven
//                    under-expanded bell bloom via params.y in [1.0, 1.45], curved high-G bend)
//                    and PAC-3 lateral ACM divert thrusters (params.y > 1.5).
//  - params.z == 6:  3D raymarched detached paraboloid bow-shock reentry plasma sheath
//                    (axisymmetric cylindrical turbulence, eyeInside-safe, zero fuselage striping).

namespace apogee::metal
{

inline constexpr const char *missileVfxMSL = R"MSL(
#include <metal_stdlib>
using namespace metal;

struct S { float4 positionSize, axisLength, params, color, bend; };
struct V { float4x4 vp; float4 eye, right, up, viewport; };
struct O {
    float4 p [[position]];
    float2 uv, bend;
    float4 params, color;
    float axial, mach;
    float3 wpos, wnorm;
    uint instanceId [[flat]];
};

inline float3 safe_normalize(float3 v, float3 fallback) {
    float lenSq = dot(v, v);
    return (all(isfinite(v)) && lenSq > 1e-10f) ? (v * rsqrt(lenSq)) : fallback;
}

inline float missile_hash_u32(uint h) {
    h ^= h >> 16u;
    h *= 0x7feb352du;
    h ^= h >> 15u;
    h *= 0x846ca68bu;
    h ^= h >> 16u;
    return float(h & 0x00ffffffu) * (1.0f / 16777216.0f);
}

inline float missile_hash(float2 p) {
    float2 fp = floor(p);
    int2 ip = int2(clamp(fp, float2(-1048576.0f), float2(1048576.0f)));
    uint hx = as_type<uint>(ip.x);
    uint hy = as_type<uint>(ip.y);
    return missile_hash_u32(hx * 0x9e3779b1u ^ hy * 0x85ebca77u ^ 0x27d4eb2du);
}

inline float missile_noise(float2 p) {
    float2 a = floor(p), f = fract(p);
    f = f * f * (3.0f - 2.0f * f);
    return mix(
        mix(missile_hash(a), missile_hash(a + float2(1.0f, 0.0f)), f.x),
        mix(missile_hash(a + float2(0.0f, 1.0f)), missile_hash(a + float2(1.0f, 1.0f)), f.x),
        f.y
    );
}

inline float missile_ign(float2 screenPos, float temporalSeed) {
    float2 sp = screenPos + fract(temporalSeed * 17.31f) * 5.588238f;
    return fract(52.9829189f * fract(dot(sp, float2(0.06711056f, 0.00583715f))));
}

inline void build_volume_basis(float3 rawAxis, thread float3& axis, thread float3& right, thread float3& up) {
    axis = safe_normalize(rawAxis, float3(0.0f, 0.0f, 1.0f));
    float3 ref = abs(axis.y) < 0.9f ? float3(0.0f, 1.0f, 0.0f) : float3(1.0f, 0.0f, 0.0f);
    // Right-handed orthonormal basis: cross(right, up) == +axis (det == +1),
    // preserving outward CCW triangle winding on all 6 faces of boxPos[36].
    right = safe_normalize(cross(ref, axis), float3(1.0f, 0.0f, 0.0f));
    up = safe_normalize(cross(axis, right), float3(0.0f, 1.0f, 0.0f));
}

vertex O missile_vfx_vs(uint v [[vertex_id]],
                        uint i [[instance_id]],
                        constant V& view [[buffer(0)]],
                        device const S* s [[buffer(1)]]) {
    constexpr float2 q[6] = {
        float2(-1.0f, -1.0f), float2(1.0f, -1.0f), float2(1.0f, 1.0f),
        float2(-1.0f, -1.0f), float2(1.0f, 1.0f),  float2(-1.0f, 1.0f)
    };
    // All 6 faces strictly CCW outward in right-handed local space:
    // cross(v1 - v0, v2 - v0) aligns with boxNrm[face] on every triangle.
    constexpr float3 boxPos[36] = {
        // +X
        float3(1,-1,-1),  float3(1,1,-1),   float3(1,1,1),    float3(1,-1,-1),  float3(1,1,1),   float3(1,-1,1),
        // -X
        float3(-1,-1,1),  float3(-1,1,1),   float3(-1,1,-1),  float3(-1,-1,1),  float3(-1,1,-1), float3(-1,-1,-1),
        // +Y
        float3(-1,1,-1),  float3(-1,1,1),   float3(1,1,1),    float3(-1,1,-1),  float3(1,1,1),   float3(1,1,-1),
        // -Y
        float3(-1,-1,1),  float3(-1,-1,-1), float3(1,-1,-1),  float3(-1,-1,1),  float3(1,-1,-1), float3(1,-1,1),
        // +Z
        float3(-1,-1,1),  float3(1,-1,1),   float3(1,1,1),    float3(-1,-1,1),  float3(1,1,1),   float3(-1,1,1),
        // -Z
        float3(-1,-1,-1), float3(-1,1,-1),  float3(1,1,-1),   float3(-1,-1,-1), float3(1,1,-1),  float3(1,-1,-1)
    };
    constexpr float3 boxNrm[6] = {
        float3(1,0,0), float3(-1,0,0), float3(0,1,0), float3(0,-1,0), float3(0,0,1), float3(0,0,-1)
    };

    S a = s[i];
    O o;
    o.instanceId = i;
    o.uv = float2(0.0f);
    o.bend = float2(0.0f);
    o.params = a.params;
    o.color = a.color;
    o.axial = 0.0f;
    o.mach = isfinite(a.bend.w) ? a.bend.w : 1.0f;
    o.wpos = float3(0.0f);
    o.wnorm = float3(0.0f, 0.0f, 1.0f);

    if (!all(isfinite(a.positionSize)) || !isfinite(a.axisLength.w) || !all(isfinite(a.params))) {
        o.p = float4(2.0f, 2.0f, 2.0f, 1.0f);
        o.color = float4(0.0f);
        return o;
    }

    if (a.params.z > 3.5f) {
        // 3D volumetric bounding box for raymarched ShockCone (4), Exhaust/Divert (5), Plasma (6).
        float3 axis, right, up;
        build_volume_basis(a.axisLength.xyz, axis, right, up);
        float W = max(a.positionSize.w, 0.0f);
        float H = max(a.axisLength.w, 0.0f);
        float3 lp = boxPos[min(v, 35u)];
        float3 ln = boxNrm[min(v / 6u, 5u)];
        float3 world = a.positionSize.xyz +
                       right * (lp.x * W) +
                       up * (lp.y * W) +
                       axis * (lp.z * H);
        float3 wnorm = safe_normalize(right * ln.x + up * ln.y + axis * ln.z, axis);
        o.p = view.vp * float4(world, 1.0f);
        o.uv = float2(W, H);
        o.wpos = world;
        o.wnorm = wnorm;
        return o;
    }

    float2 xy = q[min(v, 5u)];
    float3 viewRight = safe_normalize(view.right.xyz, float3(1.0f, 0.0f, 0.0f));
    float3 viewUp = safe_normalize(view.up.xyz, float3(0.0f, 1.0f, 0.0f));
    float3 viewFwd = safe_normalize(cross(viewRight, viewUp), float3(0.0f, 0.0f, 1.0f));
    float3 r = viewRight;
    float3 u = viewUp;
    float bendVal = 0.0f, expansion = 1.0f, axial = 0.0f;
    float3 faceUp = float3(0.0f);

    if (a.params.z > 0.5f && a.params.z < 1.5f && a.params.y >= 9.5f) {
        float3 r0, f0;
        build_volume_basis(a.axisLength.xyz, u, r0, f0);
        float ang = (a.params.y - 10.0f) * 1.04719755f;
        r = r0 * cos(ang) + f0 * sin(ang);
        float3 toEye = view.eye.xyz - a.positionSize.xyz;
        float3 sight = safe_normalize(toEye, viewFwd);
        if (dot(cross(r, u), sight) < 0.0f) r = -r;
        float3 nrm = safe_normalize(cross(r, u), sight);
        axial = smoothstep(0.08f, 0.45f, abs(dot(nrm, sight)));
        float3 safeBend = all(isfinite(a.bend.xyz)) ? a.bend.xyz : float3(0.0f);
        bendVal = clamp(dot(safeBend, r) * a.axisLength.w / max(a.positionSize.w, 0.01f), -1.5f, 1.5f);
        expansion = 1.0f + abs(bendVal);
        r *= expansion;
        float4 center = view.vp * float4(a.positionSize.xyz, 1.0f);
        float4 edge = view.vp * float4(a.positionSize.xyz + r * a.positionSize.w, 1.0f);
        if (center.w > 1e-4f && edge.w > 1e-4f) {
            float halfPixels = length((edge.xy / edge.w - center.xy / center.w) * view.viewport.zw * 0.5f);
            r *= clamp(1.5f / max(halfPixels, 1e-4f), 1.0f, 4.0f);
        }
    } else if (a.params.z > 0.5f && a.params.z < 1.5f && a.params.y > 1.5f && a.params.y < 2.5f) {
        u = safe_normalize(a.axisLength.xyz, float3(0.0f, 0.0f, 1.0f));
        float3 toEye = view.eye.xyz - a.positionSize.xyz;
        float3 sight = safe_normalize(toEye, viewFwd);
        axial = dot(sight, -u);
        r = viewRight;
        faceUp = viewUp;
    } else if ((a.params.z > 0.5f && a.params.z < 1.5f) || a.params.z > 2.5f) {
        u = safe_normalize(a.axisLength.xyz, float3(0.0f, 0.0f, 1.0f));
        float3 toEye = view.eye.xyz - a.positionSize.xyz;
        float3 sight = safe_normalize(toEye, viewFwd);
        r = cross(u, sight);
        if (dot(r, r) < 1e-8f) {
            r = viewRight - sight * dot(viewRight, sight);
            if (dot(r, r) < 1e-8f) r = viewUp - sight * dot(viewUp, sight);
        }
        r = safe_normalize(r, viewRight);
        axial = abs(dot(u, sight));
        faceUp = safe_normalize(cross(sight, r), viewUp);
        if (dot(faceUp, u) < 0.0f) {
            faceUp = -faceUp;
            r = -r;
        }

        float4 center = view.vp * float4(a.positionSize.xyz, 1.0f);
        float4 edge = view.vp * float4(a.positionSize.xyz + r * a.positionSize.w, 1.0f);
        if (a.params.z > 2.5f && a.params.z < 3.5f && center.w > 1e-4f && edge.w > 1e-4f) {
            float halfWidth = length((edge.xy / edge.w - center.xy / center.w) * view.viewport.zw * 0.5f);
            float unforeshortenedHalfLen = halfWidth * (a.axisLength.w / max(a.positionSize.w, 1e-4f));
            float hotBoost = mix(1.0f, 2.2f, clamp(a.params.y, 0.0f, 1.0f));
            float wScale = clamp((3.2f * hotBoost) / max(halfWidth, 1e-4f), 1.0f, 14.0f);
            float lScale = clamp((7.5f * hotBoost) / max(unforeshortenedHalfLen, 1e-4f), 1.0f, 14.0f);
            r *= wScale;
            a.positionSize.xyz += u * a.axisLength.w * 0.72f * (1.0f - lScale);
            u *= lScale;
        } else if (a.params.z < 1.5f && center.w > 1e-4f && edge.w > 1e-4f) {
            float halfPixels = length((edge.xy / edge.w - center.xy / center.w) * view.viewport.zw * 0.5f);
            r *= clamp(1.5f / max(halfPixels, 1e-4f), 1.0f, 4.0f);
        }
    }

    if (a.params.z < 0.5f) {
        float angle = a.params.w + a.params.x * 0.12f;
        float c = cos(angle), sn = sin(angle);
        float3 old = r;
        r = old * c + u * sn;
        u = u * c - old * sn;
        float3 safeAxis = all(isfinite(a.axisLength.xyz)) ? a.axisLength.xyz : float3(0.0f);
        float3 along = viewRight * dot(safeAxis, viewRight) +
                       viewUp * dot(safeAxis, viewUp);
        float amount = length(along);
        if (amount > 1e-4f) {
            along /= amount;
            r += along * dot(r, along) * amount;
            u += along * dot(u, along) * amount;
        }
    }

    float3 span = (a.params.z > 0.5f && a.params.z < 1.5f && a.params.y > 1.5f && a.params.y < 2.5f)
        ? (faceUp * a.positionSize.w)
        : (u * a.axisLength.w);
    float3 world = a.positionSize.xyz + r * xy.x * a.positionSize.w + span * xy.y;

    o.p = view.vp * float4(world, 1.0f);
    o.uv = xy * 0.5f + 0.5f;
    o.bend = float2(bendVal, expansion);
    o.axial = axial;
    return o;
}

fragment float4 missile_vfx_fs(O i [[stage_in]],
                               constant V& view [[buffer(0)]],
                               device const S* s [[buffer(1)]],
                               texture2d<float> smoke [[texture(0)]]) {
    if (!all(isfinite(i.color)) || !all(isfinite(i.params))) discard_fragment();

    // 1) Soft alpha-blended wispy smoke / launch steam / water-splash sprites.
    if (i.params.z < 0.5f) {
        constexpr sampler sm(coord::normalized, address::clamp_to_edge, filter::linear);
        float seedScaled = clamp(abs(i.params.w) * 1024.0f, 0.0f, 16777215.0f);
        float variation = missile_hash_u32(uint(floor(seedScaled)) ^ 0x517cc1b7u);
        float progress = clamp(i.params.x / max(i.params.y, 1e-4f), 0.0f, 1.0f);
        float frame = clamp(mix(variation * 12.0f, 58.0f + variation * 5.0f, progress) + variation, 0.0f, 63.0f);
        float n = floor(frame), next = min(63.0f, n + 1.0f);
        float2 cell = float2(fmod(n, 8.0f), floor(n / 8.0f));
        float2 nextCell = float2(fmod(next, 8.0f), floor(next / 8.0f));
        float2 texSize = max(float2(smoke.get_width(), smoke.get_height()), float2(1.0f));
        float2 texel = 1.0f / texSize;
        float2 sp = float2(i.uv.x, 1.0f - i.uv.y);
        float2 uv = clamp((cell + sp) / 8.0f, cell / 8.0f + texel * 0.55f, (cell + 1.0f) / 8.0f - texel * 0.55f);
        float2 nextUV = clamp((nextCell + sp) / 8.0f, nextCell / 8.0f + texel * 0.55f, (nextCell + 1.0f) / 8.0f - texel * 0.55f);
        float4 a = mix(smoke.sample(sm, uv), smoke.sample(sm, nextUV), fract(frame));
        float edgeMask = smoothstep(0.0f, 0.08f, sp.x) * smoothstep(1.0f, 0.92f, sp.x) *
                         smoothstep(0.0f, 0.08f, sp.y) * smoothstep(1.0f, 0.92f, sp.y);
        float fade = smoothstep(0.0f, 0.06f, i.params.x) * pow(1.0f - smoothstep(0.28f, 1.0f, progress), 1.45f);
        float detail = clamp(dot(a.rgb, float3(0.2126f, 0.7152f, 0.0722f)) / max(a.a, 0.001f), 0.0f, 1.0f);
        float alpha = a.a * i.color.a * fade * edgeMask;
        float4 outCol = float4(i.color.rgb * (0.68f + 0.32f * detail) * alpha, alpha);
        return all(isfinite(outCol)) ? outCol : float4(0.0f);
    }

    // 2) 3D Raymarched Volumes (ShockCone = 4, Exhaust / PAC-3 Divert = 5, Bow-Shock Plasma = 6).
    if (i.params.z > 3.5f) {
        bool isPlume = i.params.z > 4.5f && i.params.z < 5.5f;
        bool isPlasma = i.params.z > 5.5f;
        bool isDivert = isPlume && i.params.y > 1.5f;

        S a = s[i.instanceId];
        float3 axis, right, up;
        build_volume_basis(a.axisLength.xyz, axis, right, up);
        float W = max(a.positionSize.w, 0.05f);
        float H = max(a.axisLength.w, 0.05f);

        float3 viewToFrag = i.wpos - view.eye.xyz;
        float faceDot = dot(i.wnorm, viewToFrag);
        float3 rdW = safe_normalize(viewToFrag, axis);
        float3 relEye = view.eye.xyz - a.positionSize.xyz;
        float3 ro = float3(dot(relEye, right) / W, dot(relEye, up) / W, dot(relEye, axis) / H);
        float3 rdFrame = float3(dot(rdW, right), dot(rdW, up), dot(rdW, axis));
        float3 rd = float3(rdFrame.x / W, rdFrame.y / W, rdFrame.z / H);

        bool eyeInside = max(abs(ro.x), max(abs(ro.y), abs(ro.z))) < 1.02f;
        if (eyeInside ? (faceDot <= 0.0f) : (faceDot >= 0.0f)) discard_fragment();

        float3 safeRd = select(rd, float3(1e-6f), abs(rd) < 1e-6f);
        float3 invRd = 1.0f / safeRd;
        float3 tA = (-1.0f - ro) * invRd, tB = (1.0f - ro) * invRd;
        float3 tMin = min(tA, tB), tMax = max(tA, tB);
        float t0 = max(0.0f, max(tMin.x, max(tMin.y, tMin.z)));
        float t1 = min(tMax.x, min(tMax.y, tMax.z));
        if (!isfinite(t0) || !isfinite(t1) || t1 <= t0) discard_fragment();

        float3 invExtents = float3(1.0f / W, 1.0f / W, 1.0f / H);
        float jitter = missile_ign(i.p.xy, i.params.w);

        // --- 2A) Detached parabolic bow-shock plasma (eyeInside-safe, ZERO fuselage striping!) ---
        if (isPlasma) {
            constexpr int N = 14;
            float dt = (t1 - t0) / float(N);
            float stepNorm = clamp(dt / (1.8f * W), 0.02f, 0.40f);
            float hot = clamp(i.params.y, 0.0f, 1.0f);
            float3 accRgb = float3(0.0f);
            float accA = 0.0f;
            for (int k = 0; k < N; ++k) {
                float t = t0 + (float(k) + jitter) * dt;
                float3 q = ro + rd * t;
                float d = (1.0f - q.z) * 0.5f; // 0 at leading standoff, 1 at trailing wake
                float r = length(q.xy);
                if (r >= 0.96f || d <= 0.02f || d >= 0.98f) continue;

                // Smooth detached paraboloid bow shock: r^2 = k * max(0, d - standoff)
                float standoff = 0.14f;
                float sDist = max(0.0f, d - standoff);
                float bowR = sqrt(max(0.0f, sDist * 0.56f + 0.014f));
                float bowThick = mix(0.042f, 0.125f, pow(clamp(sDist / 0.85f, 0.0f, 1.0f), 0.75f));
                float shell = exp(-pow((r - bowR) / bowThick, 2.0f));

                // World-space aspect-aware analytic normal of the paraboloid bow shock.
                float dRdD = 0.28f / max(bowR, 0.08f);
                float3 surfN = safe_normalize(float3(q.xy / max(r, 1e-4f), dRdD * 0.5f) * invExtents, float3(0.0f, 0.0f, 1.0f));
                float fresnel = mix(0.45f, 1.35f, pow(clamp(1.0f - abs(dot(surfN, rdFrame)), 0.0f, 1.0f), 2.2f));

                // Axisymmetric periodic angular coordinates eliminate seam lines & axial striping.
                float invR = 1.0f / max(r, 0.06f);
                float ca = q.x * invR, sa = q.y * invR;
                float flow = i.params.w * 3.4f;
                float n1 = missile_noise(float2(ca * 1.4f + sa * 0.9f, d * 2.8f - flow));
                float n2 = missile_noise(float2(sa * 2.1f - ca * 1.1f, d * 5.2f - flow * 1.45f));
                float turb = mix(0.84f, 0.62f + 0.66f * (n1 * 0.62f + n2 * 0.38f), smoothstep(0.18f, 0.62f, d));

                float frontFade = smoothstep(standoff - 0.04f, standoff + 0.07f, d);
                float rearFade = pow(1.0f - smoothstep(0.55f, 0.96f, d), 1.45f);
                float3 capVec = float3(q.xy / 0.18f, (d - standoff - 0.04f) / 0.048f);
                float noseCap = exp(-dot(capVec, capVec));
                float boxFade = 1.0f - smoothstep(0.66f, 0.92f, r);
                float dens = max(shell * fresnel * frontFade * rearFade * turb,
                                 noseCap * 1.35f * (0.7f + 0.3f * hot)) * boxFade;
                float dA = clamp(dens * i.color.a * stepNorm * 2.9f, 0.0f, 1.0f);
                if (dA < 0.001f) continue;

                float3 wakeTint = mix(i.color.rgb, float3(1.0f, 0.56f, 0.18f), hot * 0.25f * (1.0f - noseCap));
                float3 coreTint = mix(float3(1.65f, 1.46f, 1.18f), float3(1.58f, 1.50f, 1.88f),
                                      hot * smoothstep(0.60f, 1.25f, fresnel) * (1.0f - d) * 0.28f);
                float3 tint = mix(wakeTint, coreTint, clamp(noseCap * 0.85f + fresnel * 0.18f * (1.0f - d), 0.0f, 1.0f) * hot);
                accRgb += (1.0f - accA) * tint * dA;
                accA += (1.0f - accA) * dA;
                if (accA > 0.97f) break;
            }
            if (accA < 0.003f || !all(isfinite(accRgb)) || !isfinite(accA)) discard_fragment();
            return float4(accRgb, accA);
        }

        // --- 2B) Crisp Fresnel thin conical Prandtl-Glauert Mach ring (ZERO blurry blob!) ---
        if (!isPlume) {
            constexpr int N = 16;
            float dt = (t1 - t0) / float(N);
            float stepNorm = clamp(dt / (1.4f * W), 0.015f, 0.32f);
            float machVal = max(i.mach, 0.95f);
            // Mach angle narrows as speed climbs through the transonic band.
            float coneSlope = clamp(mix(0.88f, 0.52f, clamp((machVal - 0.90f) / 0.48f, 0.0f, 1.0f)), 0.45f, 0.92f);
            float lipD = 0.16f;
            float3 accRgb = float3(0.0f);
            float accA = 0.0f;
            for (int k = 0; k < N; ++k) {
                float t = t0 + (float(k) + jitter) * dt;
                float3 q = ro + rd * t;
                float d = (1.0f - q.z) * 0.5f;
                float r = length(q.xy);
                if (r >= 0.98f || d <= 0.04f || d >= 0.98f) continue;

                float sc = max(0.0f, d - lipD);
                float rCone = mix(0.14f, 0.14f + coneSlope * 0.82f, pow(clamp(sc / 0.82f, 0.0f, 1.0f), 0.92f));
                // Crisp thin condensation sheet right at the shock lip, gently feathering behind.
                float thick = mix(0.022f, 0.072f, pow(clamp(sc / 0.82f, 0.0f, 1.0f), 0.85f));
                float shell = exp(-pow((r - rCone) / thick, 2.0f));

                // World-space aspect-aware conical Fresnel brightening.
                float3 coneN = safe_normalize(float3(q.xy / max(r, 1e-4f), coneSlope * 0.5f) * invExtents, float3(0.0f, 0.0f, 1.0f));
                float ndv = abs(dot(coneN, rdFrame));
                float fresnel = 0.28f + 1.55f * pow(clamp(1.0f - ndv, 0.0f, 1.0f), 2.8f);

                // Sharp shock-front onset lip + clean tapered downstream fade.
                float lip = smoothstep(lipD - 0.015f, lipD + 0.028f, d);
                float tail = pow(1.0f - smoothstep(0.32f, 0.94f, d), 1.65f);
                float lipHighlight = exp(-pow((d - lipD - 0.025f) / 0.042f, 2.0f));

                // Fine vapor wisps along the shock cone (no blotchy airbrush circles).
                float invR = 1.0f / max(r, 0.06f);
                float ca = q.x * invR, sa = q.y * invR;
                float wisp = 0.78f + 0.36f * missile_noise(float2(ca * 3.8f + sa * 2.2f, sc * 10.5f - i.params.w * 1.9f));
                float boxFade = 1.0f - smoothstep(0.84f, 0.98f, r);

                float dens = shell * fresnel * lip * (tail * wisp + lipHighlight * 0.95f) * boxFade;
                float dA = clamp(dens * i.color.a * stepNorm * 4.2f, 0.0f, 1.0f);
                if (dA < 0.001f) continue;

                float3 vaporTint = mix(i.color.rgb, float3(1.18f, 1.24f, 1.32f), clamp(lipHighlight * 0.65f + (fresnel - 0.28f) * 0.25f, 0.0f, 1.0f));
                accRgb += (1.0f - accA) * vaporTint * dA;
                accA += (1.0f - accA) * dA;
                if (accA > 0.95f) break;
            }
            if (accA < 0.003f || !all(isfinite(accRgb)) || !isfinite(accA)) discard_fragment();
            return float4(accRgb, accA);
        }

        // --- 2C) Volumetric exhaust plume: standing X-diamonds -> stratospheric bell bloom + PAC-3 divert ---
        constexpr int N = 14;
        float dt = (t1 - t0) / float(N);
        float stepNorm = clamp(dt / (1.85f * W), 0.02f, 0.42f);
        float machVal = max(i.mach, 0.5f);
        float machFactor = smoothstep(0.75f, 1.40f, machVal);
        float underExpand = isDivert ? 0.0f : clamp((i.params.y - 1.0f) / 0.45f, 0.0f, 1.0f);
        float shockFreq = isDivert ? 4.2f : mix(6.4f, 3.6f, clamp((machVal - 1.0f) / 4.5f, 0.0f, 1.0f));
        shockFreq *= mix(1.0f, 0.68f, underExpand);
        float flowRate = isDivert ? 2.6f : (2.0f + 0.85f * clamp(machVal - 1.0f, 0.0f, 4.0f));
        float phaseWrap = fmod(max(i.params.w, 0.0f), 64.0f);
        float adv = phaseWrap * 13.0f * flowRate;
        // High-G curved exhaust deflection projected into local cross-section.
        float3 safeBend = all(isfinite(a.bend.xyz)) ? a.bend.xyz : float3(0.0f);
        float2 bendLocal = float2(dot(safeBend, right), dot(safeBend, up)) * (H / W);
        bendLocal = clamp(bendLocal, float2(-0.60f), float2(0.60f));

        bool blueJet = i.color.b > i.color.r * 1.15f;
        float3 stratOuter = blueJet ? float3(0.30f, 0.36f, 1.06f) : float3(0.84f, 0.30f, 0.52f);
        float3 outerCol = isDivert ? float3(0.95f, 0.42f, 0.10f)
                        : mix(blueJet ? float3(0.12f, 0.30f, 0.92f) : float3(0.88f, 0.14f, 0.01f),
                              stratOuter, underExpand * 0.52f);
        float3 midCol   = isDivert ? float3(1.38f, 0.92f, 0.48f)
                        : (blueJet ? float3(0.48f, 0.78f, 1.24f) : float3(1.36f, 0.54f, 0.06f));
        float3 hotCol   = isDivert ? float3(1.85f, 1.72f, 1.52f)
                        : (blueJet ? float3(1.30f, 1.44f, 1.70f) : float3(1.75f, 1.54f, 1.16f));

        float3 accRgb = float3(0.0f);
        float accA = 0.0f;
        for (int k = 0; k < N; ++k) {
            float t = t0 + (float(k) + jitter) * dt;
            float3 q = ro + rd * t;
            float d = (1.0f - q.z) * 0.5f;
            if (d <= 0.002f || d >= 0.995f) continue;

            // Bend plume smoothly downstream under high-G turning.
            float2 qBent = q.xy - bendLocal * (d * d);
            float rRaw = length(q.xy);
            if (rRaw >= 0.985f) continue;

            float billow = smoothstep(isDivert ? 0.25f : 0.14f, 0.95f, d);
            float w1 = missile_noise(float2(qBent.x * 2.6f + qBent.y * 1.2f, d * 5.8f - adv * 0.82f));
            float n1 = missile_noise(float2(qBent.y * 3.6f - qBent.x * 1.4f + (w1 - 0.5f) * 1.1f, d * 9.8f - adv));
            float n2 = missile_noise(float2((qBent.x + qBent.y) * 5.8f + (n1 - 0.5f) * 1.3f, d * 19.5f - adv * 1.65f));
            float fbm = n1 * 0.56f + n2 * 0.44f;

            float build = smoothstep(d - 0.10f, d + 0.10f, i.params.x) * smoothstep(0.04f, 0.24f, i.params.x);
            float shockPos = d * shockFreq;
            float cellFrac = fract(shockPos);
            float cellFade = (1.0f - smoothstep(0.04f, isDivert ? 0.72f : 0.64f, d)) * build * machFactor;

            // Sea-level tight needle + Mach barrel -> stratospheric wide under-expanded bell bloom.
            float seaBaseR = mix(0.24f, 0.46f, smoothstep(0.0f, 0.14f, d)) * (1.0f - 0.46f * pow(smoothstep(0.28f, 1.0f, d), 1.15f));
            float bellBaseR = mix(0.26f, 0.88f, pow(smoothstep(0.02f, 0.66f, d), 0.70f)) * (1.0f - 0.12f * smoothstep(0.76f, 1.0f, d));
            float baseR = isDivert
                ? mix(0.22f, 0.44f, smoothstep(0.0f, 0.18f, d)) * (1.0f - 0.58f * pow(smoothstep(0.22f, 1.0f, d), 1.05f))
                : mix(seaBaseR, bellBaseR, underExpand);
            float pinch = 1.0f - (0.16f * mix(1.0f, 0.25f, underExpand)) * cellFade * pow(sin(cellFrac * 3.14159265f), 1.6f);
            float R = baseR * pinch * mix(0.96f, 0.66f + 0.78f * fbm, billow * (isDivert ? 0.65f : mix(1.0f, 0.72f, underExpand)));

            float2 qSway = qBent + float2(w1 - 0.5f, n1 - 0.5f) * (0.18f * billow * (isDivert ? 0.35f : mix(1.0f, 0.65f, underExpand)));
            float rs = length(qSway);
            float rn = rs / max(R, 0.02f);

            // Real oblique shock X-diamond lattice (softening in thin stratospheric air).
            float triWave = abs(cellFrac * 2.0f - 1.0f);
            float obliqueWave = exp(-pow(abs(rn * 0.88f - triWave * 0.64f) / 0.11f, 2.0f));
            float nodeDiamond = max(0.0f, 1.0f - (abs(cellFrac - 0.5f) * 3.6f + rn * 2.4f));
            float diamondScale = mix(1.0f, 0.32f, underExpand);
            float diamondCell = clamp((obliqueWave * 0.72f + pow(nodeDiamond, 1.8f) * 1.15f) * cellFade * diamondScale, 0.0f, 1.35f);

            float outer = 1.0f - smoothstep(mix(0.22f, 0.14f, underExpand), 1.04f + 0.24f * n2, rn);
            float core = pow(clamp(1.0f - smoothstep(0.04f, mix(0.44f, 0.58f, underExpand), rn), 0.0f, 1.0f), 1.35f) * (1.0f - smoothstep(0.08f, 0.70f, d));
            float ends = smoothstep(0.01f, 0.06f, d) * smoothstep(0.99f, mix(0.68f, 0.76f, underExpand), d);
            float boxFade = 1.0f - smoothstep(mix(0.84f, 0.88f, underExpand), 0.995f, rRaw);
            float tongue = mix(1.0f, smoothstep(0.22f, 0.78f, fbm + 0.36f * (1.0f - d)), billow * (isDivert ? 0.45f : mix(0.78f, 0.50f, underExpand)));
            float bellRim = underExpand * exp(-pow((rn - 0.82f) / 0.18f, 2.0f)) * smoothstep(0.08f, 0.35f, d) * (1.0f - smoothstep(0.70f, 0.98f, d)) * 0.42f;
            float dens = (outer * ends * boxFade * tongue * (0.62f + 0.52f * fbm) * (0.48f + 0.46f * core + diamondCell * 0.68f) + bellRim * boxFade);
            float dA = clamp(dens * i.color.a * stepNorm * (isDivert ? 4.4f : mix(3.9f, 3.4f, underExpand)), 0.0f, 1.0f);
            if (dA < 0.001f) continue;

            float heatBand = clamp(core * 0.75f + diamondCell * 0.92f + (1.0f - d) * 0.36f * outer + (fbm - 0.45f) * 0.25f - bellRim * 0.45f, 0.0f, 1.0f);
            float3 col = heatBand < 0.50f
                ? mix(outerCol, midCol, heatBand / 0.50f)
                : mix(midCol, hotCol, (heatBand - 0.50f) / 0.50f);
            accRgb += (1.0f - accA) * col * dA;
            accA += (1.0f - accA) * dA;
            if (accA > 0.98f) break;
        }
        if (accA < 0.003f || !all(isfinite(accRgb)) || !isfinite(accA)) discard_fragment();
        return float4(accRgb, accA);
    }

    float2 p = i.uv * 2.0f - 1.0f;

    // 3) Distant reentry streak fallback.
    if (i.params.z > 2.5f) {
        float t = i.uv.y;
        float n = missile_noise(float2(t * 9.0f - i.params.w * 1.4f, p.x * 2.0f + i.params.w * 0.19f));
        float width = mix(0.08f, 0.30f, smoothstep(0.10f, 0.74f, t)) * (0.78f + 0.42f * n);
        float wake = (1.0f - smoothstep(width * 0.35f, width * 1.35f, abs(p.x + (n - 0.5f) * 0.07f))) *
                     smoothstep(0.06f, 0.48f, t) * (1.0f - smoothstep(0.76f, 0.92f, t));
        float2 h = float2(p.x / (0.46f + 0.10f * i.params.x), (t - 0.72f) / (0.15f + 0.03f * i.params.x));
        float head = 1.0f - smoothstep(0.28f, 1.05f, length(h) + (n - 0.5f) * 0.14f);
        float edgeMask = smoothstep(1.0f, 0.88f, t) * smoothstep(0.0f, 0.08f, t) * (1.0f - smoothstep(0.78f, 1.0f, abs(p.x)));
        float alpha = clamp(max(wake * 0.72f, head), 0.0f, 1.0f) * edgeMask * i.color.a;
        float edgeWarm = i.params.y * 0.16f * (1.0f - head * 0.8f);
        float3 tint = mix(i.color.rgb, float3(1.0f, 0.60f, 0.24f), edgeWarm);
        tint = mix(tint, float3(1.42f, 1.28f, 1.04f), clamp(head, 0.0f, 1.0f) * clamp(i.params.y, 0.0f, 1.0f) * 0.60f);
        float4 outCol = float4(tint * alpha, alpha);
        return all(isfinite(outCol)) ? outCol : float4(0.0f);
    }

    // 4) Ignition / launch / contact flash.
    if (i.params.z > 1.5f) {
        float r = length(p);
        float a = (1.0f - smoothstep(0.12f, 1.0f, r)) * i.color.a;
        float4 outCol = float4(mix(i.color.rgb, float3(1.0f, 0.95f, 0.78f), 1.0f - smoothstep(0.0f, 0.45f, r)) * a, a);
        return all(isfinite(outCol)) ? outCol : float4(0.0f);
    }

    // 5) Nozzle-anchored rear throat glow.
    if (i.params.y > 1.5f && i.params.y < 2.5f) {
        float rearVis = smoothstep(0.20f, 0.82f, i.axial);
        float radius = length(p);
        float endNoise = missile_noise(float2(atan2(p.y, p.x) * 2.4f, radius * 5.0f - i.params.w * 5.5f));
        float endBody = (1.0f - smoothstep(0.10f, 0.95f, radius)) * (0.76f + 0.30f * endNoise);
        float endCore = 1.0f - smoothstep(0.04f, 0.46f, radius);
        float machVal = max(i.mach, 0.5f);
        float3 hotCore = mix(float3(1.0f, 0.94f, 0.80f), float3(0.88f, 0.96f, 1.0f), clamp((machVal - 1.4f) / 3.5f, 0.0f, 1.0f) * 0.45f);
        float endAlpha = endBody * i.color.a * rearVis * (0.58f + 0.42f * endCore);
        float3 endColor = mix(i.color.rgb * 0.90f, hotCore, endCore * 0.88f);
        float4 outCol = float4(endColor * endAlpha, endAlpha);
        return all(isfinite(outCol)) ? outCol : float4(0.0f);
    }

    // 6) 2D oblique X-diamond plume fallback (for billboard mode params.z == 1).
    bool isFinnedRibbon = i.params.y >= 9.5f;
    float along = (p.y + 1.0f) * 0.5f;
    float downstream = 1.0f - along;
    float machVal = max(i.mach, 0.5f);
    float machFactor = smoothstep(0.80f, 1.45f, machVal);
    float underExpand = isFinnedRibbon ? 0.0f : clamp((i.params.y - 1.0f) / 0.45f, 0.0f, 1.0f);
    float shockFreq = mix(7.0f, 3.8f, clamp((machVal - 1.0f) / 4.5f, 0.0f, 1.0f)) * mix(1.0f, 0.68f, underExpand);
    float flowRate = 2.1f + 0.85f * clamp(machVal - 1.0f, 0.0f, 4.0f);
    float advect = i.params.w * 12.5f * flowRate;
    float w1 = missile_noise(float2(p.x * 3.0f, downstream * 6.5f - advect * 0.85f));
    float n1 = missile_noise(float2(p.x * 4.4f + (w1 - 0.5f) * 1.3f, downstream * 10.0f - advect));
    float n2 = missile_noise(float2(p.x * 9.2f + (n1 - 0.5f) * 1.8f, downstream * 21.0f - advect * 1.65f));
    float fbm = n1 * 0.60f + n2 * 0.40f;
    float billow = smoothstep(0.08f, 0.95f, downstream);
    float sway = (w1 - 0.5f) * 0.24f * billow + (n2 - 0.5f) * 0.14f * billow;
    float build = smoothstep(downstream - 0.08f, downstream + 0.08f, i.params.x) * smoothstep(0.06f, 0.30f, i.params.x);
    float shockPos = downstream * shockFreq;
    float cellFrac = fract(shockPos);
    float cellFade = (1.0f - smoothstep(0.04f, 0.62f, downstream)) * build * machFactor;
    float seaProfile = mix(0.38f, 0.64f, smoothstep(0.0f, 0.14f, downstream)) * (1.0f - 0.42f * pow(smoothstep(0.25f, 1.0f, downstream), 1.1f));
    float bellProfile = mix(0.36f, 0.92f, pow(smoothstep(0.02f, 0.68f, downstream), 0.72f)) * (1.0f - 0.14f * smoothstep(0.76f, 1.0f, downstream));
    float baseProfile = mix(seaProfile, bellProfile, underExpand);
    float pinch = 1.0f - (0.16f * mix(1.0f, 0.25f, underExpand)) * cellFade * pow(sin(cellFrac * 3.14159265f), 1.6f);
    float width = baseProfile * pinch * mix(0.95f, 0.58f + 0.95f * fbm, billow);
    float x = abs(p.x + sway);
    float rn = x / max(width, 0.02f);
    float triWave = abs(cellFrac * 2.0f - 1.0f);
    float obliqueWave = exp(-pow(abs(rn * 0.90f - triWave * 0.62f) / 0.12f, 2.0f));
    float nodeDiamond = max(0.0f, 1.0f - (abs(cellFrac - 0.5f) * 3.6f + rn * 2.4f));
    float diamonds = clamp((obliqueWave * 0.70f + pow(nodeDiamond, 1.8f) * 1.10f) * cellFade * mix(1.0f, 0.32f, underExpand), 0.0f, 1.3f);

    float tongueMask = smoothstep(0.22f, 0.78f, fbm + 0.38f * (1.0f - downstream));
    float edgeSoft = mix(0.25f, 0.62f, billow);
    float body = pow(clamp(1.0f - smoothstep(width * (1.0f - edgeSoft), width * (1.05f + 0.30f * n2), x), 0.0f, 1.0f), 1.15f) *
                 mix(1.0f, tongueMask, billow * 0.82f);
    float core = pow(clamp(1.0f - smoothstep(width * 0.03f, width * 0.40f, x), 0.0f, 1.0f), 1.30f) *
                 (1.0f - smoothstep(0.10f, 0.72f, downstream));
    float ends = smoothstep(0.0f, 0.32f, along) * smoothstep(0.0f, 0.02f, downstream + 0.015f);
    float sideVis = isFinnedRibbon ? i.axial : (1.0f - smoothstep(0.84f, 0.97f, i.axial));
    float alpha = clamp(body * ends * i.color.a * (0.68f + 0.52f * fbm) * (0.52f + 0.42f * core + diamonds * 0.62f) * sideVis, 0.0f, 1.0f);
    bool blueJet = i.color.b > i.color.r * 1.15f;
    float heatBand = clamp(core * 0.78f + diamonds * 0.92f + along * 0.38f * body + (fbm - 0.45f) * 0.32f, 0.0f, 1.0f);
    float3 outerCol = blueJet ? float3(0.14f, 0.32f, 0.92f) : float3(0.82f, 0.12f, 0.01f);
    float3 midCol   = blueJet ? float3(0.48f, 0.78f, 1.18f) : float3(1.30f, 0.50f, 0.05f);
    float3 hotCol   = blueJet ? float3(1.25f, 1.40f, 1.65f) : float3(1.68f, 1.48f, 1.08f);
    float3 sideColor = heatBand < 0.50f
        ? mix(outerCol, midCol, heatBand / 0.50f)
        : mix(midCol, hotCol, (heatBand - 0.50f) / 0.50f);
    float4 outCol = float4(sideColor * alpha, alpha);
    return all(isfinite(outCol)) ? outCol : float4(0.0f);
}
)MSL";

} // namespace apogee::metal
