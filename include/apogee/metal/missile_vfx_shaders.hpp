#pragma once

// Portable Metal Shading Language (MSL) source for Apogee missile VFX.
// Zero Apple framework headers required — compile this string at runtime on macOS/iOS via
// [device newLibraryWithSource:[NSString stringWithUTF8String:apogee::metal::missileVfxMSL] ...]
//
// Upgraded visuals relative to legacy sprite-based shaders:
//  - params.z == 4: Crisp Fresnel thin conical Prandtl-Glauert Mach condensation rings
//                   (no blurry airbrush cone blob).
//  - params.z == 5: Standing oblique-shock X-diamond exhaust cells with curved high-G bend
//                   (no polka-dot centerline blobs) and crisp PAC-3 divert jets (params.y > 1.5).
//  - params.z == 6: Detached hyperboloid/paraboloid bow-shock reentry plasma sheath with
//                   axisymmetric cylindrical flow turbulence (zero fuselage striping).
//  - params.z < 0.5: Smoothly cross-faded 8x8 premultiplied wispy smoke & splash sprites.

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
};

float missile_hash(float2 p) {
    return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453);
}

float missile_noise(float2 p) {
    float2 a = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(missile_hash(a), missile_hash(a + float2(1.0, 0.0)), f.x),
        mix(missile_hash(a + float2(0.0, 1.0)), missile_hash(a + float2(1.0, 1.0)), f.x),
        f.y
    );
}

vertex O missile_vfx_vs(uint v [[vertex_id]],
                        uint i [[instance_id]],
                        constant V& view [[buffer(0)]],
                        device const S* s [[buffer(1)]]) {
    constexpr float2 q[6] = {
        float2(-1.0, -1.0), float2(1.0, -1.0), float2(1.0, 1.0),
        float2(-1.0, -1.0), float2(1.0, 1.0),  float2(-1.0, 1.0)
    };
    constexpr float3 boxPos[36] = {
        // +X
        float3(1,-1,-1), float3(1,1,-1), float3(1,1,1),  float3(1,-1,-1), float3(1,1,1),  float3(1,-1,1),
        // -X
        float3(-1,-1,1), float3(-1,1,1), float3(-1,1,-1), float3(-1,-1,1), float3(-1,1,-1), float3(-1,-1,-1),
        // +Y
        float3(-1,1,-1), float3(-1,1,1), float3(1,1,1),  float3(-1,1,-1), float3(1,1,1),  float3(1,1,-1),
        // -Y
        float3(-1,-1,1), float3(-1,-1,-1), float3(1,-1,-1), float3(-1,-1,1), float3(1,-1,-1), float3(1,-1,1),
        // +Z
        float3(-1,-1,1), float3(-1,1,1), float3(1,1,1),  float3(-1,-1,1), float3(1,1,1),  float3(1,-1,1),
        // -Z
        float3(-1,-1,-1), float3(1,-1,-1), float3(1,1,-1), float3(-1,-1,-1), float3(1,1,-1), float3(-1,1,-1)
    };
    constexpr float3 boxNrm[6] = {
        float3(1,0,0), float3(-1,0,0), float3(0,1,0), float3(0,-1,0), float3(0,0,1), float3(0,0,-1)
    };

    S a = s[i];
    if (a.params.z > 3.5) {
        // 3D volumetric bounding box for raymarched ShockCone (4), Exhaust/Divert (5), Plasma (6).
        float3 axis = normalize(a.axisLength.xyz);
        float3 ref = abs(axis.y) < 0.9 ? float3(0, 1, 0) : float3(1, 0, 0);
        float3 right = normalize(cross(axis, ref));
        float3 up = cross(right, axis);
        float3 lp = boxPos[v];
        float3 ln = boxNrm[v / 6];
        float3 world = a.positionSize.xyz +
                       right * (lp.x * a.positionSize.w) +
                       up * (lp.y * a.positionSize.w) +
                       axis * (lp.z * a.axisLength.w);
        float3 wnorm = normalize(right * ln.x + up * ln.y + axis * ln.z);
        O o;
        o.p = view.vp * float4(world, 1.0);
        o.uv = float2(a.positionSize.w, a.axisLength.w);
        o.bend = float2(float(i), 0.0);
        o.params = a.params;
        o.color = a.color;
        o.axial = 0.0;
        o.mach = a.bend.w;
        o.wpos = world;
        o.wnorm = wnorm;
        return o;
    }

    float2 xy = q[v];
    float3 r = view.right.xyz;
    float3 u = view.up.xyz;
    float bend = 0.0, expansion = 1.0, axial = 0.0;
    float3 faceUp = float3(0.0);

    if (a.params.z > 0.5 && a.params.z < 1.5 && a.params.y >= 9.5) {
        u = normalize(a.axisLength.xyz);
        float3 ref = abs(u.y) < 0.9 ? float3(0, 1, 0) : float3(1, 0, 0);
        float3 r0 = normalize(cross(u, ref));
        float3 f0 = cross(r0, u);
        float ang = (a.params.y - 10.0) * 1.04719755;
        r = r0 * cos(ang) + f0 * sin(ang);
        float3 nrm = normalize(cross(u, r));
        float3 toEye = view.eye.xyz - a.positionSize.xyz;
        float3 sight = dot(toEye, toEye) > 1e-8 ? normalize(toEye) : normalize(cross(view.right.xyz, view.up.xyz));
        axial = smoothstep(0.08, 0.45, abs(dot(nrm, sight)));
        bend = clamp(dot(a.bend.xyz, r) * a.axisLength.w / max(a.positionSize.w, 0.01), -1.5, 1.5);
        expansion = 1.0 + abs(bend);
        r *= expansion;
        float4 center = view.vp * float4(a.positionSize.xyz, 1.0);
        float4 edge = view.vp * float4(a.positionSize.xyz + r * a.positionSize.w, 1.0);
        if (center.w > 1e-4 && edge.w > 1e-4) {
            float halfPixels = length((edge.xy / edge.w - center.xy / center.w) * view.viewport.zw * 0.5);
            r *= clamp(1.5 / max(halfPixels, 1e-4), 1.0, 4.0);
        }
    } else if (a.params.z > 0.5 && a.params.z < 1.5 && a.params.y > 1.5 && a.params.y < 2.5) {
        u = normalize(a.axisLength.xyz);
        float3 toEye = view.eye.xyz - a.positionSize.xyz;
        float3 sight = dot(toEye, toEye) > 1e-8 ? normalize(toEye) : normalize(cross(view.right.xyz, view.up.xyz));
        axial = dot(sight, -u);
        r = view.right.xyz;
        faceUp = view.up.xyz;
    } else if ((a.params.z > 0.5 && a.params.z < 1.5) || a.params.z > 2.5) {
        u = normalize(a.axisLength.xyz);
        float3 toEye = view.eye.xyz - a.positionSize.xyz;
        float3 sight = dot(toEye, toEye) > 1e-8 ? normalize(toEye) : normalize(cross(view.right.xyz, view.up.xyz));
        r = cross(u, sight);
        if (dot(r, r) < 1e-8) {
            r = view.right.xyz - sight * dot(view.right.xyz, sight);
            if (dot(r, r) < 1e-8) r = view.up.xyz - sight * dot(view.up.xyz, sight);
        }
        r = normalize(r);
        axial = abs(dot(u, sight));
        faceUp = normalize(cross(sight, r));
        if (dot(faceUp, u) < 0.0) faceUp = -faceUp;

        float4 center = view.vp * float4(a.positionSize.xyz, 1.0);
        float4 edge = view.vp * float4(a.positionSize.xyz + r * a.positionSize.w, 1.0);
        if (a.params.z > 2.5 && a.params.z < 3.5 && center.w > 1e-4 && edge.w > 1e-4) {
            float halfWidth = length((edge.xy / edge.w - center.xy / center.w) * view.viewport.zw * 0.5);
            float unforeshortenedHalfLen = halfWidth * (a.axisLength.w / max(a.positionSize.w, 1e-4));
            float hotBoost = mix(1.0, 2.2, clamp(a.params.y, 0.0, 1.0));
            float wScale = clamp((3.2 * hotBoost) / max(halfWidth, 1e-4), 1.0, 14.0);
            float lScale = clamp((7.5 * hotBoost) / max(unforeshortenedHalfLen, 1e-4), 1.0, 14.0);
            r *= wScale;
            a.positionSize.xyz += u * a.axisLength.w * 0.72 * (1.0 - lScale);
            u *= lScale;
        } else if (a.params.z < 1.5 && center.w > 1e-4 && edge.w > 1e-4) {
            float halfPixels = length((edge.xy / edge.w - center.xy / center.w) * view.viewport.zw * 0.5);
            r *= clamp(1.5 / max(halfPixels, 1e-4), 1.0, 4.0);
        }
    }

    if (a.params.z < 0.5) {
        float angle = a.params.w + a.params.x * 0.12;
        float c = cos(angle), sn = sin(angle);
        float3 old = r;
        r = old * c + u * sn;
        u = u * c - old * sn;
        float3 along = view.right.xyz * dot(a.axisLength.xyz, view.right.xyz) +
                       view.up.xyz * dot(a.axisLength.xyz, view.up.xyz);
        float amount = length(along);
        if (amount > 1e-4) {
            along /= amount;
            r += along * dot(r, along) * amount;
            u += along * dot(u, along) * amount;
        }
    }

    float3 span = (a.params.z > 0.5 && a.params.z < 1.5 && a.params.y > 1.5 && a.params.y < 2.5)
        ? (faceUp * a.positionSize.w)
        : (u * a.axisLength.w);
    float3 world = a.positionSize.xyz + r * xy.x * a.positionSize.w + span * xy.y;

    O o;
    o.p = view.vp * float4(world, 1.0);
    o.uv = xy * 0.5 + 0.5;
    o.bend = float2(bend, expansion);
    o.params = a.params;
    o.color = a.color;
    o.axial = axial;
    o.mach = a.bend.w;
    o.wpos = float3(0.0);
    o.wnorm = float3(0.0);
    return o;
}

fragment float4 missile_vfx_fs(O i [[stage_in]],
                               constant V& view [[buffer(0)]],
                               device const S* s [[buffer(1)]],
                               texture2d<float> smoke [[texture(0)]]) {
    // 1) Soft alpha-blended wispy smoke / launch steam / water-splash sprites.
    if (i.params.z < 0.5) {
        constexpr sampler sm(coord::normalized, address::clamp_to_edge, filter::linear);
        float variation = fract(sin(i.params.w * 37.73) * 43758.5453);
        float progress = clamp(i.params.x / max(i.params.y, 1e-4), 0.0, 1.0);
        float frame = clamp(mix(variation * 12.0, 58.0 + variation * 5.0, progress) + variation, 0.0, 63.0);
        float n = floor(frame), next = min(63.0, n + 1.0);
        float2 cell = float2(fmod(n, 8.0), floor(n / 8.0));
        float2 nextCell = float2(fmod(next, 8.0), floor(next / 8.0));
        float2 texel = 1.0 / float2(smoke.get_width(), smoke.get_height());
        float2 p = float2(i.uv.x, 1.0 - i.uv.y);
        float2 uv = clamp((cell + p) / 8.0, cell / 8.0 + texel * 0.55, (cell + 1.0) / 8.0 - texel * 0.55);
        float2 nextUV = clamp((nextCell + p) / 8.0, nextCell / 8.0 + texel * 0.55, (nextCell + 1.0) / 8.0 - texel * 0.55);
        float4 a = mix(smoke.sample(sm, uv), smoke.sample(sm, nextUV), fract(frame));
        float edgeMask = smoothstep(0.0, 0.08, p.x) * smoothstep(1.0, 0.92, p.x) *
                         smoothstep(0.0, 0.08, p.y) * smoothstep(1.0, 0.92, p.y);
        float fade = smoothstep(0.0, 0.06, i.params.x) * pow(1.0 - smoothstep(0.28, 1.0, progress), 1.45);
        float detail = clamp(dot(a.rgb, float3(0.2126, 0.7152, 0.0722)) / max(a.a, 0.001), 0.0, 1.0);
        float alpha = a.a * i.color.a * fade * edgeMask;
        return float4(i.color.rgb * (0.68 + 0.32 * detail) * alpha, alpha);
    }

    float2 p = i.uv * 2.0 - 1.0;

    // 2) 3D Raymarched Volumes (ShockCone = 4, Exhaust / PAC-3 Divert = 5, Bow-Shock Plasma = 6).
    if (i.params.z > 3.5) {
        bool isPlume = i.params.z > 4.5 && i.params.z < 5.5;
        bool isPlasma = i.params.z > 5.5;
        bool isDivert = isPlume && i.params.y > 1.5;

        float3 viewToFrag = i.wpos - view.eye.xyz;
        float faceDot = dot(i.wnorm, viewToFrag);
        S a = s[uint(i.bend.x + 0.5)];
        float3 axis = normalize(a.axisLength.xyz);
        float3 ref = abs(axis.y) < 0.9 ? float3(0, 1, 0) : float3(1, 0, 0);
        float3 right = normalize(cross(axis, ref));
        float3 up = cross(right, axis);
        float W = max(a.positionSize.w, 0.05);
        float H = max(a.axisLength.w, 0.05);
        float3 rdW = normalize(viewToFrag);
        float3 relEye = view.eye.xyz - a.positionSize.xyz;
        float3 ro = float3(dot(relEye, right) / W, dot(relEye, up) / W, dot(relEye, axis) / H);
        float3 rd = float3(dot(rdW, right) / W, dot(rdW, up) / W, dot(rdW, axis) / H);

        bool eyeInside = max(abs(ro.x), max(abs(ro.y), abs(ro.z))) < 1.02;
        if (eyeInside ? (faceDot <= 0.0) : (faceDot >= 0.0)) discard_fragment();

        float3 safeRd = select(rd, float3(1e-6), abs(rd) < 1e-6);
        float3 invRd = 1.0 / safeRd;
        float3 tA = (-1.0 - ro) * invRd, tB = (1.0 - ro) * invRd;
        float3 tMin = min(tA, tB), tMax = max(tA, tB);
        float t0 = max(0.0, max(tMin.x, max(tMin.y, tMin.z)));
        float t1 = min(tMax.x, min(tMax.y, tMax.z));
        if (t1 <= t0) discard_fragment();

        float3 rdUnit = normalize(rd);
        float jitter = missile_hash(i.p.xy + fract(i.params.w * 17.31));

        // --- 2A) Detached parabolic bow-shock plasma (ZERO fuselage striping!) ---
        if (isPlasma) {
            constexpr int N = 12;
            float dt = (t1 - t0) / float(N);
            float stepNorm = clamp(dt / (1.8 * W), 0.02, 0.40);
            float hot = clamp(i.params.y, 0.0, 1.0);
            float3 accRgb = float3(0.0);
            float accA = 0.0;
            for (int k = 0; k < N; ++k) {
                float t = t0 + (float(k) + jitter) * dt;
                float3 q = ro + rd * t;
                float d = (1.0 - q.z) * 0.5; // 0 at leading standoff, 1 at trailing wake
                float r = length(q.xy);
                if (r >= 0.96 || d <= 0.02 || d >= 0.98) continue;

                // Smooth detached paraboloid bow shock: r^2 = k * max(0, d - standoff)
                float standoff = 0.14;
                float sDist = max(0.0, d - standoff);
                float bowR = sqrt(max(0.0, sDist * 0.56 + 0.014));
                float bowThick = mix(0.042, 0.125, pow(clamp(sDist / 0.85, 0.0, 1.0), 0.75));
                float shell = exp(-pow((r - bowR) / bowThick, 2.0));

                // Analytic normal of the paraboloid shock for grazing Fresnel rim brightening.
                float dRdD = 0.28 / max(bowR, 0.08);
                float3 surfN = normalize(float3(q.xy / max(r, 1e-4), dRdD));
                float fresnel = mix(0.45, 1.35, pow(1.0 - abs(dot(surfN, rdUnit)), 2.2));

                // Axisymmetric periodic angular coordinates eliminate seam lines & axial striping.
                float invR = 1.0 / max(r, 0.06);
                float ca = q.x * invR, sa = q.y * invR;
                float flow = i.params.w * 3.4;
                float n1 = missile_noise(float2(ca * 1.4 + sa * 0.9, d * 2.8 - flow));
                float n2 = missile_noise(float2(sa * 2.1 - ca * 1.1, d * 5.2 - flow * 1.45));
                float turb = mix(0.84, 0.62 + 0.66 * (n1 * 0.62 + n2 * 0.38), smoothstep(0.18, 0.62, d));

                float frontFade = smoothstep(standoff - 0.04, standoff + 0.07, d);
                float rearFade = pow(1.0 - smoothstep(0.55, 0.96, d), 1.45);
                float noseCap = exp(-dot(float3(q.xy / 0.18, (d - standoff - 0.04) / 0.048),
                                         float3(q.xy / 0.18, (d - standoff - 0.04) / 0.048)));
                float boxFade = 1.0 - smoothstep(0.66, 0.92, r);
                float dens = max(shell * fresnel * frontFade * rearFade * turb,
                                 noseCap * 1.35 * (0.7 + 0.3 * hot)) * boxFade;
                float dA = clamp(dens * i.color.a * stepNorm * 2.9, 0.0, 1.0);
                if (dA < 0.001) continue;

                float3 wakeTint = mix(i.color.rgb, float3(1.0, 0.56, 0.18), hot * 0.25 * (1.0 - noseCap));
                float3 coreTint = float3(1.65, 1.46, 1.18);
                float3 tint = mix(wakeTint, coreTint, clamp(noseCap * 0.85 + fresnel * 0.18 * (1.0 - d), 0.0, 1.0) * hot);
                accRgb += (1.0 - accA) * tint * dA;
                accA += (1.0 - accA) * dA;
                if (accA > 0.97) break;
            }
            if (accA < 0.003) discard_fragment();
            return float4(accRgb, accA);
        }

        // --- 2B) Crisp Fresnel thin conical Prandtl-Glauert Mach ring (ZERO blurry blob!) ---
        if (!isPlume) {
            constexpr int N = 16;
            float dt = (t1 - t0) / float(N);
            float stepNorm = clamp(dt / (1.4 * W), 0.015, 0.32);
            float machVal = max(i.mach, 0.95);
            // Mach angle narrows as speed climbs through the transonic band.
            float coneSlope = clamp(mix(0.88, 0.52, clamp((machVal - 0.90) / 0.48, 0.0, 1.0)), 0.45, 0.92);
            float lipD = 0.16;
            float3 accRgb = float3(0.0);
            float accA = 0.0;
            for (int k = 0; k < N; ++k) {
                float t = t0 + (float(k) + jitter) * dt;
                float3 q = ro + rd * t;
                float d = (1.0 - q.z) * 0.5;
                float r = length(q.xy);
                if (r >= 0.98 || d <= 0.04 || d >= 0.98) continue;

                float s = max(0.0, d - lipD);
                float rCone = mix(0.14, 0.14 + coneSlope * 0.82, pow(clamp(s / 0.82, 0.0, 1.0), 0.92));
                // Crisp thin condensation sheet right at the shock lip, gently feathering behind.
                float thick = mix(0.022, 0.072, pow(clamp(s / 0.82, 0.0, 1.0), 0.85));
                float shell = exp(-pow((r - rCone) / thick, 2.0));

                // Thin conical Fresnel brightening makes the silhouette razor-crisp from every angle.
                float3 coneN = normalize(float3(q.xy / max(r, 1e-4), coneSlope * 0.85));
                float ndv = abs(dot(coneN, rdUnit));
                float fresnel = 0.28 + 1.55 * pow(max(1.0 - ndv, 0.0), 2.8);

                // Sharp shock-front onset lip + clean tapered downstream fade.
                float lip = smoothstep(lipD - 0.015, lipD + 0.028, d);
                float tail = pow(1.0 - smoothstep(0.32, 0.94, d), 1.65);
                float lipHighlight = exp(-pow((d - lipD - 0.025) / 0.042, 2.0));

                // Fine vapor wisps along the shock cone (no blotchy airbrush circles).
                float invR = 1.0 / max(r, 0.06);
                float ca = q.x * invR, sa = q.y * invR;
                float wisp = 0.78 + 0.36 * missile_noise(float2(ca * 3.8 + sa * 2.2, s * 10.5 - i.params.w * 1.9));
                float boxFade = 1.0 - smoothstep(0.84, 0.98, r);

                float dens = shell * fresnel * lip * (tail * wisp + lipHighlight * 0.95) * boxFade;
                float dA = clamp(dens * i.color.a * stepNorm * 4.2, 0.0, 1.0);
                if (dA < 0.001) continue;

                float3 vaporTint = mix(i.color.rgb, float3(1.18, 1.24, 1.32), clamp(lipHighlight * 0.65 + (fresnel - 0.28) * 0.25, 0.0, 1.0));
                accRgb += (1.0 - accA) * vaporTint * dA;
                accA += (1.0 - accA) * dA;
                if (accA > 0.95) break;
            }
            if (accA < 0.003) discard_fragment();
            return float4(accRgb, accA);
        }

        // --- 2C) Volumetric exhaust plume with standing X-diamond oblique shocks (ZERO polka-dots!) ---
        constexpr int N = 12;
        float dt = (t1 - t0) / float(N);
        float stepNorm = clamp(dt / (1.85 * W), 0.02, 0.42);
        float machVal = max(i.mach, 0.5);
        float machFactor = smoothstep(0.75, 1.40, machVal);
        float shockFreq = isDivert ? 4.2 : mix(6.4, 3.6, clamp((machVal - 1.0) / 4.5, 0.0, 1.0));
        float flowRate = isDivert ? 2.6 : (2.0 + 0.85 * clamp(machVal - 1.0, 0.0, 4.0));
        float phaseWrap = fmod(max(i.params.w, 0.0), 64.0);
        float adv = phaseWrap * 13.0 * flowRate;
        // High-G curved exhaust deflection projected into local cross-section.
        float2 bendLocal = float2(dot(a.bend.xyz, right), dot(a.bend.xyz, up)) * (a.axisLength.w / W);
        bendLocal = clamp(bendLocal, float2(-0.42), float2(0.42));

        bool blueJet = i.color.b > i.color.r * 1.15;
        float3 outerCol = isDivert ? float3(0.95, 0.42, 0.10)
                        : (blueJet ? float3(0.12, 0.30, 0.92) : float3(0.88, 0.14, 0.01));
        float3 midCol   = isDivert ? float3(1.38, 0.92, 0.48)
                        : (blueJet ? float3(0.48, 0.78, 1.24) : float3(1.36, 0.54, 0.06));
        float3 hotCol   = isDivert ? float3(1.85, 1.72, 1.52)
                        : (blueJet ? float3(1.30, 1.44, 1.70) : float3(1.75, 1.54, 1.16));

        float3 accRgb = float3(0.0);
        float accA = 0.0;
        for (int k = 0; k < N; ++k) {
            float t = t0 + (float(k) + jitter) * dt;
            float3 q = ro + rd * t;
            float d = (1.0 - q.z) * 0.5;
            if (d <= 0.002 || d >= 0.995) continue;

            // Bend plume smoothly downstream under high-G turning.
            float2 qBent = q.xy - bendLocal * (d * d);
            float rRaw = length(q.xy);
            if (rRaw >= 0.98) continue;

            float billow = smoothstep(isDivert ? 0.25 : 0.14, 0.95, d);
            float w1 = missile_noise(float2(qBent.x * 2.6 + qBent.y * 1.2, d * 5.8 - adv * 0.82));
            float n1 = missile_noise(float2(qBent.y * 3.6 - qBent.x * 1.4 + (w1 - 0.5) * 1.1, d * 9.8 - adv));
            float n2 = missile_noise(float2((qBent.x + qBent.y) * 5.8 + (n1 - 0.5) * 1.3, d * 19.5 - adv * 1.65));
            float fbm = n1 * 0.56 + n2 * 0.44;

            float build = smoothstep(d - 0.10, d + 0.10, i.params.x) * smoothstep(0.04, 0.24, i.params.x);
            float shockPos = d * shockFreq;
            float cellFrac = fract(shockPos);
            float cellFade = (1.0 - smoothstep(0.04, isDivert ? 0.72 : 0.64, d)) * build * machFactor;

            float baseR = isDivert
                ? mix(0.22, 0.44, smoothstep(0.0, 0.18, d)) * (1.0 - 0.58 * pow(smoothstep(0.22, 1.0, d), 1.05))
                : mix(0.26, 0.50, smoothstep(0.0, 0.14, d)) * (1.0 - 0.44 * pow(smoothstep(0.28, 1.0, d), 1.15));
            float pinch = 1.0 - 0.16 * cellFade * pow(sin(cellFrac * 3.14159265), 1.6);
            float R = baseR * pinch * mix(0.96, 0.66 + 0.78 * fbm, billow * (isDivert ? 0.65 : 1.0));

            float2 qSway = qBent + float2(w1 - 0.5, n1 - 0.5) * (0.18 * billow * (isDivert ? 0.35 : 1.0));
            float rs = length(qSway);
            float rn = rs / max(R, 0.02);

            // Real oblique shock X-diamond lattice (crossing shock cones, NOT circular dots).
            float triWave = abs(cellFrac * 2.0 - 1.0); // V-shape: 0 at cell center, 1 at nodes
            float obliqueWave = exp(-pow(abs(rn * 0.88 - triWave * 0.64) / 0.11, 2.0));
            // Tight diamond node where converging oblique shocks cross the jet centerline.
            float nodeDiamond = max(0.0, 1.0 - (abs(cellFrac - 0.5) * 3.6 + rn * 2.4));
            float diamondCell = clamp((obliqueWave * 0.72 + pow(nodeDiamond, 1.8) * 1.15) * cellFade, 0.0, 1.35);

            float outer = 1.0 - smoothstep(0.22, 1.04 + 0.24 * n2, rn);
            float core = pow(clamp(1.0 - smoothstep(0.04, 0.44, rn), 0.0, 1.0), 1.35) * (1.0 - smoothstep(0.08, 0.70, d));
            float ends = smoothstep(0.01, 0.06, d) * smoothstep(0.99, 0.68, d);
            float boxFade = 1.0 - smoothstep(0.76, 0.98, rRaw);
            float tongue = mix(1.0, smoothstep(0.22, 0.78, fbm + 0.36 * (1.0 - d)), billow * (isDivert ? 0.45 : 0.78));
            float dens = outer * ends * boxFade * tongue * (0.62 + 0.52 * fbm) * (0.48 + 0.46 * core + diamondCell * 0.68);
            float dA = clamp(dens * i.color.a * stepNorm * (isDivert ? 4.4 : 3.9), 0.0, 1.0);
            if (dA < 0.001) continue;

            float heatBand = clamp(core * 0.75 + diamondCell * 0.92 + (1.0 - d) * 0.36 * outer + (fbm - 0.45) * 0.25, 0.0, 1.0);
            float3 col = heatBand < 0.50
                ? mix(outerCol, midCol, heatBand / 0.50)
                : mix(midCol, hotCol, (heatBand - 0.50) / 0.50);
            accRgb += (1.0 - accA) * col * dA;
            accA += (1.0 - accA) * dA;
            if (accA > 0.98) break;
        }
        if (accA < 0.003) discard_fragment();
        return float4(accRgb, accA);
    }

    // 3) Distant reentry streak fallback.
    if (i.params.z > 2.5) {
        float t = i.uv.y;
        float n = missile_noise(float2(t * 9.0 - i.params.w * 1.4, p.x * 2.0 + i.params.w * 0.19));
        float width = mix(0.08, 0.30, smoothstep(0.10, 0.74, t)) * (0.78 + 0.42 * n);
        float wake = (1.0 - smoothstep(width * 0.35, width * 1.35, abs(p.x + (n - 0.5) * 0.07))) *
                     smoothstep(0.06, 0.48, t) * (1.0 - smoothstep(0.76, 0.92, t));
        float2 h = float2(p.x / (0.46 + 0.10 * i.params.x), (t - 0.72) / (0.15 + 0.03 * i.params.x));
        float head = 1.0 - smoothstep(0.28, 1.05, length(h) + (n - 0.5) * 0.14);
        float edgeMask = smoothstep(1.0, 0.88, t) * smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.78, 1.0, abs(p.x)));
        float alpha = clamp(max(wake * 0.72, head), 0.0, 1.0) * edgeMask * i.color.a;
        float edgeWarm = i.params.y * 0.16 * (1.0 - head * 0.8);
        float3 tint = mix(i.color.rgb, float3(1.0, 0.60, 0.24), edgeWarm);
        tint = mix(tint, float3(1.42, 1.28, 1.04), clamp(head, 0.0, 1.0) * clamp(i.params.y, 0.0, 1.0) * 0.60);
        return float4(tint * alpha, alpha);
    }

    // 4) Ignition / launch / contact flash.
    if (i.params.z > 1.5) {
        float r = length(p);
        float a = (1.0 - smoothstep(0.12, 1.0, r)) * i.color.a;
        return float4(mix(i.color.rgb, float3(1.0, 0.95, 0.78), 1.0 - smoothstep(0.0, 0.45, r)) * a, a);
    }

    // 5) Nozzle-anchored rear throat glow.
    if (i.params.y > 1.5 && i.params.y < 2.5) {
        float rearVis = smoothstep(0.20, 0.82, i.axial);
        float radius = length(p);
        float endNoise = missile_noise(float2(atan2(p.y, p.x) * 2.4, radius * 5.0 - i.params.w * 5.5));
        float endBody = (1.0 - smoothstep(0.10, 0.95, radius)) * (0.76 + 0.30 * endNoise);
        float endCore = 1.0 - smoothstep(0.04, 0.46, radius);
        float machVal = max(i.mach, 0.5);
        float3 hotCore = mix(float3(1.0, 0.94, 0.80), float3(0.88, 0.96, 1.0), clamp((machVal - 1.4) / 3.5, 0.0, 1.0) * 0.45);
        float endAlpha = endBody * i.color.a * rearVis * (0.58 + 0.42 * endCore);
        float3 endColor = mix(i.color.rgb * 0.90, hotCore, endCore * 0.88);
        return float4(endColor * endAlpha, endAlpha);
    }

    // 6) 2D oblique X-diamond plume fallback (for billboard mode params.z == 1).
    float along = (p.y + 1.0) * 0.5;
    float downstream = 1.0 - along;
    float machVal = max(i.mach, 0.5);
    float machFactor = smoothstep(0.80, 1.45, machVal);
    float shockFreq = mix(7.0, 3.8, clamp((machVal - 1.0) / 4.5, 0.0, 1.0));
    float flowRate = 2.1 + 0.85 * clamp(machVal - 1.0, 0.0, 4.0);
    float advect = i.params.w * 12.5 * flowRate;
    float w1 = missile_noise(float2(p.x * 3.0, downstream * 6.5 - advect * 0.85));
    float n1 = missile_noise(float2(p.x * 4.4 + (w1 - 0.5) * 1.3, downstream * 10.0 - advect));
    float n2 = missile_noise(float2(p.x * 9.2 + (n1 - 0.5) * 1.8, downstream * 21.0 - advect * 1.65));
    float fbm = n1 * 0.60 + n2 * 0.40;
    float billow = smoothstep(0.08, 0.95, downstream);
    float sway = (w1 - 0.5) * 0.24 * billow + (n2 - 0.5) * 0.14 * billow;
    float build = smoothstep(downstream - 0.08, downstream + 0.08, i.params.x) * smoothstep(0.06, 0.30, i.params.x);
    float shockPos = downstream * shockFreq;
    float cellFrac = fract(shockPos);
    float cellFade = (1.0 - smoothstep(0.04, 0.62, downstream)) * build * machFactor;
    float baseProfile = mix(0.38, 0.64, smoothstep(0.0, 0.14, downstream)) * (1.0 - 0.42 * pow(smoothstep(0.25, 1.0, downstream), 1.1));
    float pinch = 1.0 - 0.16 * cellFade * pow(sin(cellFrac * 3.14159265), 1.6);
    float width = baseProfile * pinch * mix(0.95, 0.58 + 0.95 * fbm, billow);
    float x = abs(p.x + sway);
    float rn = x / max(width, 0.02);
    float triWave = abs(cellFrac * 2.0 - 1.0);
    float obliqueWave = exp(-pow(abs(rn * 0.90 - triWave * 0.62) / 0.12, 2.0));
    float nodeDiamond = max(0.0, 1.0 - (abs(cellFrac - 0.5) * 3.6 + rn * 2.4));
    float diamonds = clamp((obliqueWave * 0.70 + pow(nodeDiamond, 1.8) * 1.10) * cellFade, 0.0, 1.3);

    float tongueMask = smoothstep(0.22, 0.78, fbm + 0.38 * (1.0 - downstream));
    float edgeSoft = mix(0.25, 0.62, billow);
    float body = pow(clamp(1.0 - smoothstep(width * (1.0 - edgeSoft), width * (1.05 + 0.30 * n2), x), 0.0, 1.0), 1.15) *
                 mix(1.0, tongueMask, billow * 0.82);
    float core = pow(clamp(1.0 - smoothstep(width * 0.03, width * 0.40, x), 0.0, 1.0), 1.30) *
                 (1.0 - smoothstep(0.10, 0.72, downstream));
    float ends = smoothstep(0.0, 0.32, along) * smoothstep(0.0, 0.02, downstream + 0.015);
    float sideVis = 1.0 - smoothstep(0.84, 0.97, i.axial);
    float alpha = clamp(body * ends * i.color.a * (0.68 + 0.52 * fbm) * (0.52 + 0.42 * core + diamonds * 0.62) * sideVis, 0.0, 1.0);
    bool blueJet = i.color.b > i.color.r * 1.15;
    float heatBand = clamp(core * 0.78 + diamonds * 0.92 + along * 0.38 * body + (fbm - 0.45) * 0.32, 0.0, 1.0);
    float3 outerCol = blueJet ? float3(0.14, 0.32, 0.92) : float3(0.82, 0.12, 0.01);
    float3 midCol   = blueJet ? float3(0.48, 0.78, 1.18) : float3(1.30, 0.50, 0.05);
    float3 hotCol   = blueJet ? float3(1.25, 1.40, 1.65) : float3(1.68, 1.48, 1.08);
    float3 sideColor = heatBand < 0.50
        ? mix(outerCol, midCol, heatBand / 0.50)
        : mix(midCol, hotCol, (heatBand - 0.50) / 0.50);
    return float4(sideColor * alpha, alpha);
}
)MSL";

} // namespace apogee::metal
