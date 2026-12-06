(() => {
  "use strict";
  const W = (window.WorldApp = window.WorldApp || {});
  const GLSL_HEADER = `#version 300 es\nprecision highp float;\nprecision highp int;\n`;
  const GLSL_NOISE = `
    float hash12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*0.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
    float vnoise(vec2 p){
      vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
      return mix(mix(hash12(i),hash12(i+vec2(1,0)),f.x), mix(hash12(i+vec2(0,1)),hash12(i+vec2(1,1)),f.x), f.y);
    }
    float fbm2D(vec2 p){
      float v=0.0, a=0.5; mat2 m=mat2(0.8,-0.6,0.6,0.8);
      for(int i=0;i<4;i++){ v+=a*vnoise(p); p=m*p*2.03; a*=0.5; }
      return v;
    }
    float fbm2D2(vec2 p){
      float v=0.0, a=0.6667; mat2 m=mat2(0.8,-0.6,0.6,0.8);
      for(int i=0;i<2;i++){ v+=a*vnoise(p); p=m*p*2.03; a*=0.5; }
      return v;
    }
    vec3 vnoiseGrad(vec2 p){
      vec2 i=floor(p), f=fract(p);
      vec2 u=f*f*(3.0-2.0*f), du=6.0*f*(1.0-f);
      float a=hash12(i), b=hash12(i+vec2(1.0,0.0)), c=hash12(i+vec2(0.0,1.0)), d=hash12(i+vec2(1.0,1.0));
      float k1=b-a, k2=c-a, k3=a-b-c+d;
      return vec3(a + k1*u.x + k2*u.y + k3*u.x*u.y, du * vec2(k1 + k3*u.y, k2 + k3*u.x));
    }
  `;
  const GLSL_ATMO_PBR = `
    uniform vec3 uCamPos, uSunDir, uSunCol, uSkyZenith, uSkyHorizon, uFogCol;
    uniform float uFogDensity, uExposure, uLightning, uCloudCover, uUnlockedStage, uBoundaryMist, uTrueSight;
    uniform vec4 uPointLights[8]; uniform int uPointLightCount;

    float evalCloudShadow(vec3 wp, float t){
      vec2 cUv = (wp.xz + uSunDir.xz / max(uSunDir.y, 0.22) * (135.0 - wp.y)) * 0.0042 + vec2(t * 0.008, t * 0.004);
      float c = smoothstep(0.54 - uCloudCover * 0.18, 0.82, fbm2D2(cUv));
      return 1.0 - c * 0.65 * smoothstep(0.04, 0.22, uSunDir.y);
    }

    vec3 evalPBR(vec3 N, vec3 V, vec3 L, vec3 alb, float rough, vec3 lCol){
      vec3 H = normalize(V + L);
      float NdL = max(dot(N, L), 0.0), NdV = max(dot(N, V), 0.001), NdH = max(dot(N, H), 0.0), VdH = max(dot(V, H), 0.0);
      float a = max(rough * rough, 0.045), a2 = a * a;
      float d = NdH * NdH * (a2 - 1.0) + 1.0;
      float D = a2 / (3.14159265 * d * d);
      float k = (rough + 1.0); k = (k * k) / 8.0;
      float G = (NdV / (NdV * (1.0 - k) + k)) * (NdL / (NdL * (1.0 - k) + k));
      vec3 F0 = vec3(0.04); vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdH, 5.0);
      vec3 spec = (D * G * F) / max(4.0 * NdV * NdL, 0.001);
      return ((1.0 - F) * alb / 3.14159265 + spec) * lCol * NdL;
    }

    // 3-point hemisphere ambient (ground bounce + horizon + zenith) + sky specular IBL
    vec3 evalAmbientIBL(vec3 N, vec3 V, vec3 alb, float rough, float ao){
      vec3 groundCol = mix(uSkyHorizon * 0.30, vec3(0.16, 0.17, 0.12), 0.45);
      groundCol = mix(groundCol, vec3(0.11, 0.09, 0.07), uTrueSight * 0.7);
      vec3 skyAmb = mix(uSkyHorizon * 0.44, uSkyZenith * 0.68, clamp(N.y, 0.0, 1.0));
      vec3 hemi = mix(groundCol, skyAmb, smoothstep(-0.6, 0.35, N.y));
      float goldenMask = smoothstep(0.0, 0.08, uSunDir.y) * (1.0 - smoothstep(0.14, 0.34, uSunDir.y)) * (1.0 - smoothstep(0.4, 0.85, uCloudCover));
      hemi *= mix(vec3(1.0), vec3(0.90, 0.93, 1.18), goldenMask * 0.55);
      float overcastMask = smoothstep(0.45, 0.88, uCloudCover);
      hemi = mix(hemi, vec3(dot(hemi, vec3(0.2126, 0.7152, 0.0722))), overcastMask * 0.55);
      vec3 diff = alb * hemi * ao;

      // Approximate sky specular reflection weighted by Fresnel and roughness
      vec3 R = reflect(-V, N);
      float NdV = max(dot(N, V), 0.0);
      float fres = 0.04 + (max(1.0 - rough, 0.04) - 0.04) * pow(1.0 - NdV, 5.0);
      vec3 envSpec = mix(uSkyHorizon * 0.68, uSkyZenith * 0.90, pow(max(R.y, 0.0), 0.55));
      envSpec = mix(groundCol * 0.85, envSpec, smoothstep(-0.15, 0.15, R.y));
      vec3 spec = envSpec * fres * (1.0 - rough * 0.84) * ao * 0.34;

      return (diff + spec) * (1.0 + uLightning * 1.35);
    }

    vec3 evalPointLights(vec3 wp, vec3 N, vec3 V, vec3 alb, float rough){
      vec3 sum = vec3(0.0);
      for(int i=0; i<8; i++){
        if(i >= uPointLightCount) break;
        vec4 pl = uPointLights[i];
        vec3 d = pl.xyz - wp; float dist2 = dot(d, d);
        if(dist2 > 900.0) continue;
        vec3 L = d * inversesqrt(dist2 + 1e-4);
        float att = 1.0 / (1.0 + 0.09 * dist2 + 0.004 * dist2 * dist2);
        vec3 col = pl.w < 0.0 ? vec3(0.58, 0.88, 1.0) * (-pl.w) : vec3(1.0, 0.68, 0.34) * pl.w;
        sum += evalPBR(N, V, L, alb, rough, col * att * 2.2);
      }
      return sum;
    }

    vec3 applyAtmosphereFog(vec3 col, vec3 wp, float fogScale){
      vec3 dv = wp - uCamPos; float dist = length(dv);
      vec3 dir = dv / max(dist, 0.001);
      float hFog = exp(-max(wp.y, 0.0) * 0.052) * 0.72 + 0.28;
      float mistBoost = 1.0 + uBoundaryMist * 1.4;
      float f = 1.0 - exp(-dist * uFogDensity * fogScale * hFog * mistBoost);
      f = clamp(f + uBoundaryMist * smoothstep(6.0, 34.0, dist) * 0.36, 0.0, 0.90);
      float sunAlign = max(dot(dir, uSunDir), 0.0);
      float mie = pow(sunAlign, 6.0) * 0.50 + pow(sunAlign, 24.0) * 0.28;
      vec3 fCol = mix(uFogCol, uSunCol * 1.12, clamp(mie, 0.0, 0.68)) + vec3(0.45, 0.55, 0.72) * uLightning;
      // Preserve crisp silhouette relief on high snow-capped alpine peaks seen from Act 1
      float peakProtect = smoothstep(55.0, 155.0, wp.y);
      float aerialFade = smoothstep(105.0, 760.0, dist) * mix(0.55, 0.26, peakProtect);
      f *= mix(1.0, 0.68, peakProtect);
      col = mix(col, mix(uSkyHorizon, uSkyZenith, 0.32) * vec3(0.92, 0.96, 1.04), aerialFade);
      return mix(col, fCol, clamp(f, 0.0, 0.92));
    }

    float evalTerritoryLockedMask(vec2 xz){
      if(uUnlockedStage >= 2.999) return 0.0;
      float lockG = 1.0 - smoothstep(0.0, 1.0, uUnlockedStage);
      float lockB = 1.0 - smoothstep(1.0, 2.0, uUnlockedStage);
      float lockS = 1.0 - smoothstep(2.0, 3.0, uUnlockedStage);
      float dGlade = length(vec2(xz.x + 15.0, (xz.y + 22.0) * 1.05));
      float wGlade = (1.0 - smoothstep(108.0, 222.0, dGlade)) + 0.04 * (1.0 - smoothstep(0.0, 210.0, xz.y));
      float dBay = length(vec2((xz.x - 342.0) * 0.92, (xz.y - 128.0) * 1.05));
      float wBay = (1.0 - smoothstep(142.0, 292.0, dBay)) * smoothstep(82.0, 210.0, xz.x);
      float dCaldera = length(vec2((xz.x + 18.0) * 0.88, (xz.y + 42.0) * 1.05));
      float wSpires = smoothstep(-38.0, -172.0, xz.y) * smoothstep(158.0, 268.0, dCaldera) * (1.0 - smoothstep(488.0, 630.0, dCaldera));
      float dTerr = length(vec2((xz.x + 82.0) * 0.85, (xz.y - 262.0) * 0.95));
      float wTerr = (1.0 - smoothstep(188.0, 382.0, dTerr)) * smoothstep(22.0, 158.0, xz.y) * (1.0 - wBay * 0.85) + 0.04 * smoothstep(-60.0, 180.0, xz.y);
      float wSum = max(wTerr + wGlade + wBay + wSpires, 0.001);
      float rawLocked = (wGlade * lockG + wBay * lockB + wSpires * lockS) / wSum;
      return smoothstep(0.18, 0.52, rawLocked);
    }

    vec3 applyLockedMistVeil(vec3 col, float lockedMask){
      return mix(col, uFogCol * vec3(0.94, 0.98, 1.05), clamp(lockedMask, 0.0, 1.0) * 0.56);
    }
  `;
  const GLSL_SHADOW = `
    uniform sampler2D uShadowMap; uniform mat4 uLightVP;
    const vec2 POISSON[12] = vec2[12](
      vec2(-0.326,-0.406), vec2(-0.840,-0.074), vec2(-0.696,0.457), vec2(-0.203,0.621),
      vec2(0.962,-0.195), vec2(0.473,-0.480), vec2(0.519,0.767), vec2(0.185,-0.893),
      vec2(0.507,0.064), vec2(0.896,0.412), vec2(-0.322,-0.933), vec2(-0.792,-0.598)
    );
    float sampleShadow(vec3 wp, vec3 N){
      vec4 lp = uLightVP * vec4(wp + N * 0.14, 1.0);
      vec3 p = lp.xyz / lp.w * 0.5 + 0.5;
      float edge = max(abs(p.x - 0.5), abs(p.y - 0.5)) * 2.0;
      if(edge >= 0.98 || p.z > 1.0) return 1.0;
      float ang = hash12(gl_FragCoord.xy) * 6.28318;
      mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
      vec2 ts = 1.65 / vec2(textureSize(uShadowMap, 0));
      float s = 0.0;
      for(int i=0; i<8; i++){
        float d = texture(uShadowMap, p.xy + (rot * POISSON[i]) * ts).r;
        s += (p.z - 0.0016 <= d) ? 1.0 : 0.0;
      }
      return mix(s / 8.0, 1.0, smoothstep(0.80, 0.98, edge));
    }
  `;
  const GLSL_INST = `
    vec3 applyWindSway(vec3 p, vec3 wp, float sway, float t, float wStr){
      if(sway <= 0.001) return p;
      float wave = sin(wp.x * 0.11 + wp.z * 0.08 - t * 2.15) * 0.65 + sin(wp.x * 0.23 - wp.z * 0.17 - t * 3.1) * 0.35;
      float ph = wp.x * 0.21 + wp.z * 0.17;
      float g1 = sin(t * 1.65 + ph) * 0.45 + wave * 0.55;
      float g2 = cos(t * 1.35 + wp.z * 0.23 - wp.x * 0.14) * 0.35 + wave * 0.42;
      p.x += g1 * sway * 0.32 * wStr;
      p.z += g2 * sway * 0.25 * wStr;
      return p;
    }
    mat3 instBasis(float rot, float leanAmt, float seed){
      float c = cos(rot), s = sin(rot);
      mat3 ry = mat3(c,0.0,s, 0.0,1.0,0.0, -s,0.0,c);
      float lx = (fract(seed * 17.3) - 0.5) * leanAmt;
      float lz = (fract(seed * 31.7) - 0.5) * leanAmt;
      mat3 rl = mat3(1.0, lx, 0.0, -lx, 1.0, lz, 0.0, -lz, 1.0);
      return ry * rl;
    }
  `;

  function createProgram(gl, vsSrc, fsSrc, vsInc = "", fsInc = "") {
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, GLSL_HEADER + src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error(gl.getShaderInfoLog(sh), src);
        throw new Error("Shader compile failed");
      }
      return sh;
    };
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vsInc + vsSrc));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsInc + fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  // ─── Shaders & Pipelines ────────────────────────────────────────────────
  const progs = {};
  function buildShaders(gl) {
    const fsQuadVS = `out vec2 vUv; void main(){ vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2); vUv=p; gl_Position=vec4(p*2.0-1.0,0.0,1.0); }`;

    // 1. Sky Dome: Rayleigh/Mie + Self-Shadowed FBM Clouds + Moon + Starfield + Aurora + Shooting Stars
    const skyDomeVS = `out vec2 vUv; void main(){ vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2); vUv=p; gl_Position=vec4(p*2.0-1.0,1.0,1.0); }`;
    progs.sky = createProgram(
      gl,
      skyDomeVS,
      `
      uniform mat4 uInvVP; uniform vec3 uSunDir, uSunCol, uSkyZenith, uSkyHorizon;
      uniform float uTime, uCloudCover, uLightning, uAuroraStrength, uTrueSight;
      in vec2 vUv;
      layout(location=0) out vec4 fragColor; layout(location=1) out vec4 fragOcc;
      void main(){
        vec4 nearP = uInvVP * vec4(vUv*2.0-1.0, -1.0, 1.0);
        vec4 farP  = uInvVP * vec4(vUv*2.0-1.0,  1.0, 1.0);
        vec3 dir = normalize(farP.xyz/farP.w - nearP.xyz/nearP.w);
        float h = max(dir.y, 0.0);
        vec3 sky = mix(uSkyHorizon, uSkyZenith, pow(h, 0.56));
        float sunDot = max(dot(dir, uSunDir), 0.0);
        // Subtle warm horizon scatter near sun
        float horizGlow = exp(-h * 7.5) * pow(sunDot, 2.0) * 0.18;
        sky += uSunCol * (pow(sunDot, 7.0) * 0.30 + pow(sunDot, 180.0) * 1.35 + horizGlow);
        float sunDisk = smoothstep(0.9991, 0.99965, sunDot);
        sky += uSunCol * sunDisk * 5.2;

        // Night Moon, Starfield, Milky Way Band, Aurora Borealis & Shooting Stars
        float night = smoothstep(0.24, 0.02, uSunDir.y);
        if(night > 0.01 && dir.y > 0.02){
          vec3 moonDir = normalize(vec3(-uSunDir.x, max(-uSunDir.y + 0.38, 0.22), -uSunDir.z));
          float md = max(dot(dir, moonDir), 0.0);
          sky += vec3(0.75, 0.85, 1.0) * (pow(md, 64.0) * 0.4 + smoothstep(0.9993, 0.9996, md) * 3.0) * night;
          float mwBand = exp(-pow((dir.x * 0.72 + dir.z * 0.48 - dir.y * 0.52) * 2.8, 2.0));
          float mwDust = fbm2D(dir.xz / (dir.y + 0.45) * 2.6 + vec2(3.1, -1.7));
          sky += vec3(0.055, 0.075, 0.135) * mwBand * smoothstep(0.32, 0.78, mwDust) * night * smoothstep(0.04, 0.35, dir.y);
          vec2 stUv = dir.xz / (dir.y + 0.32) * 105.0;
          float st = hash12(floor(stUv));
          if(st > 0.9922){
            float tw = 0.55 + 0.45 * sin(uTime * 3.2 + st * 900.0);
            vec3 stCol = mix(vec3(0.78, 0.88, 1.0), vec3(1.0, 0.90, 0.76), fract(st * 137.0));
            sky += stCol * smoothstep(0.9922, 1.0, st) * tw * night * smoothstep(0.03, 0.24, dir.y) * 1.85 * (1.0 - uTrueSight * 0.45);
          }
          if(uAuroraStrength > 0.02 && dir.y > 0.08){
            vec2 aUv = dir.xz / (dir.y + 0.22);
            float wave = sin(aUv.x * 1.8 + uTime * 0.18 + fbm2D(aUv * 0.7 + uTime * 0.04) * 3.2);
            float ribbon = exp(-abs(wave) * 3.4) * fbm2D(vec2(aUv.x * 2.2, aUv.y * 0.6 - uTime * 0.07));
            float vMask = smoothstep(0.08, 0.32, dir.y) * (1.0 - smoothstep(0.55, 0.92, dir.y));
            vec3 aCol = mix(vec3(0.12, 1.55, 0.82), vec3(0.62, 0.30, 1.45), smoothstep(0.22, 0.62, dir.y));
            sky += aCol * ribbon * vMask * night * uAuroraStrength * 1.15 * (1.0 - uTrueSight * 0.85);
          }
          float slot = floor(uTime * 0.14);
          float phase = fract(uTime * 0.14);
          if(phase < 0.085 && hash12(vec2(slot, 9.1)) > 0.45){
            vec2 stStart = vec2(hash12(vec2(slot,1.7))-0.5, 0.28 + hash12(vec2(slot,3.3))*0.35);
            vec2 stPos = stStart + vec2(0.26, -0.11) * (phase / 0.085);
            vec2 d2 = vec2(atan(dir.x, dir.z)*0.28, dir.y) - stPos;
            float streak = exp(-length(vec2(d2.x*14.0, d2.y*42.0))) * sin((phase/0.085)*3.14159);
            sky += vec3(1.5, 1.75, 2.2) * streak * night;
          }
        }

        // Self-Shadowed Luminous Cumulus Clouds with Golden Silver Lining
        if(dir.y > 0.02){
          vec2 cUv = dir.xz / (dir.y + 0.18) * 1.35 + vec2(uTime * 0.008, uTime * 0.004);
          float dens = fbm2D(cUv);
          float c = smoothstep(0.50 - uCloudCover * 0.18, 0.82, dens);
          if(c > 0.005){
            vec2 sunStep = uSunDir.xz * 0.14;
            float densSun = fbm2D(cUv + sunStep);
            float lit = clamp((dens - densSun) * 2.8 + 0.62, 0.22, 1.28);
            float silver = pow(sunDot, 8.0) * (1.0 - c) * 0.95;
            vec3 shadowCol = mix(uSkyHorizon * 0.62, uSkyZenith * 0.74, 0.42);
            vec3 brightCol = uSunCol * 0.96 + vec3(0.42);
            vec3 cCol = mix(shadowCol, brightCol, clamp(lit * (0.48 + 0.52 * sunDot), 0.0, 1.0));
            cCol += uSunCol * silver;
            cCol += vec3(0.65, 0.78, 1.0) * uLightning * 1.4;
            if(uTrueSight > 0.001){
              vec3 toxicCloud = mix(vec3(0.24, 0.19, 0.15), vec3(0.88, 0.62, 0.34), clamp(lit, 0.0, 1.0));
              cCol = mix(cCol, toxicCloud, uTrueSight * 0.78);
            }
            sky = mix(sky, cCol, c * smoothstep(0.02, 0.22, dir.y) * 0.84);
          }
        }
        if(uTrueSight > 0.001){
          sky = mix(sky, vec3(0.46, 0.31, 0.17) * max(uSunDir.y * 1.4 + 0.25, 0.18), exp(-h * 4.8) * uTrueSight * 0.55);
        }
        sky += vec3(0.32, 0.42, 0.58) * uLightning;
        fragColor = vec4(sky, 1.0);
        fragOcc = vec4(uSunCol * (sunDisk * 2.8 + pow(sunDot, 22.0) * 0.45), 1.0);
      }
    `,
      "",
      GLSL_NOISE,
    );

    // 2. Terrain: Sanctuary Provinces (Dry-Stone Terraces, Travertine Springs, Basalt Cliffs, Pale Limestone Spires)
    progs.terrain = createProgram(
      gl,
      `
      layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNorm; layout(location=2) in vec4 aBiome; layout(location=3) in vec3 aGroundData;
      uniform mat4 uViewProj;
      uniform vec4 uSkirtHole;
      out vec3 vWorldPos, vNorm; out vec4 vBiome; out float vAO, vBay, vSpires;
      void main(){
        vec3 wp = aPos;
        if(uSkirtHole.z > uSkirtHole.x && wp.x > uSkirtHole.x && wp.x < uSkirtHole.z && wp.z > uSkirtHole.y && wp.z < uSkirtHole.w){
          wp.y -= 0.45;
        }
        vWorldPos=wp; vNorm=aNorm; vBiome=aBiome; vAO=aGroundData.x; vBay=aGroundData.y; vSpires=aGroundData.z; gl_Position=uViewProj*vec4(wp,1.0);
      }
    `,
      `
      uniform sampler2D uSoilAlb, uSoilNR, uRockAlb, uRockNR, uPathMask;
      uniform float uWetness, uRain, uTime;
      uniform vec4 uProvincePower, uPulseWave, uPathBounds, uSubsystems;
      uniform vec3 uPulseColor;
      in vec3 vWorldPos, vNorm; in vec4 vBiome; in float vAO, vBay, vSpires;
      layout(location=0) out vec4 fragColor; layout(location=1) out vec4 fragOcc;

      vec3 triplanarCol(sampler2D t, vec3 p, vec3 n, float sc){
        vec3 w = pow(abs(n), vec3(4.0)); w /= (w.x + w.y + w.z + 1e-4);
        return texture(t, p.zy*sc).rgb*w.x + texture(t, p.xz*sc).rgb*w.y + texture(t, p.xy*sc).rgb*w.z;
      }
      vec3 triplanarNormal(sampler2D t, vec3 p, vec3 n, float sc){
        vec3 w = pow(abs(n), vec3(4.0)); w /= (w.x + w.y + w.z + 1e-4);
        vec3 nx = texture(t, p.zy*sc).rgb * 2.0 - 1.0;
        vec3 ny = texture(t, p.xz*sc).rgb * 2.0 - 1.0;
        vec3 nz = texture(t, p.xy*sc).rgb * 2.0 - 1.0;
        vec3 wx = vec3(0.0, nx.y, nx.x);
        vec3 wy = vec3(ny.x, 0.0, ny.y);
        vec3 wz = vec3(nz.x, nz.y, 0.0);
        return wx * w.x + wy * w.y + wz * w.z;
      }

      void main(){
        vec3 N = normalize(vNorm);
        vec3 V = normalize(uCamPos - vWorldPos);
        float dist = length(uCamPos - vWorldPos);
        float slope = 1.0 - clamp(N.y, 0.0, 1.0);
        vec2 uv = vWorldPos.xz * 0.16;
        vec3 soilA = mix(texture(uSoilAlb, uv).rgb, texture(uSoilAlb, uv*0.37 + 0.41).rgb, 0.45) * 1.12;
        float turfDetail = mix(0.88 + 0.24 * vnoise(vWorldPos.xz * 2.2), 1.0, smoothstep(28.0, 110.0, dist));
        float meadowPatch = fbm2D2(vWorldPos.xz * 0.085);
        float cloverFleck = vnoise(vWorldPos.xz * 0.65);
        vec3 meadowTint = mix(vec3(0.92, 0.98, 0.88), vec3(1.12, 1.06, 0.84), smoothstep(0.32, 0.74, meadowPatch));
        meadowTint = mix(meadowTint, vec3(0.86, 1.04, 0.84), smoothstep(0.58, 0.88, cloverFleck) * 0.35);
        soilA *= turfDetail * meadowTint;

        float macro = vnoise(vWorldPos.xz * 0.032);
        soilA *= mix(0.90, 1.14, macro);

        // Biome Albedo Blending (Wind-Step Terraces, Sun-Spring Glade, Mirror-Tide Sand, Alpine Snow, Overgrown Dirt Pathways)
        vec2 pathUv = (vWorldPos.xz - uPathBounds.xy) * uPathBounds.z;
        float bakedPath = (pathUv.x > 0.0 && pathUv.x < 1.0 && pathUv.y > 0.0 && pathUv.y < 1.0) ? texture(uPathMask, pathUv).r : 0.0;
        float rawPath = max(vBiome.w, bakedPath);
        float pathMask = 0.0;
        float sandM = 1.0 - smoothstep(-0.2, 1.35, vWorldPos.y);
        float snowM = smoothstep(0.45, 0.85, vBiome.z) * (1.0 - smoothstep(0.32, 0.58, slope));

        vec3 terraceQuiet = vec3(0.84, 0.90, 0.76);
        vec3 terraceGold = vec3(1.18, 0.99, 0.56);
        vec3 terraceTint = mix(terraceQuiet, terraceGold, uProvincePower.x);
        vec3 gladeTint = vec3(0.62, 0.94, 0.60);
        vec3 defaultTint = vec3(0.78, 0.92, 0.64);
        vec3 grassTint = mix(defaultTint, terraceTint, clamp(vBiome.x, 0.0, 1.0));
        grassTint = mix(grassTint, gladeTint, clamp(vBiome.y, 0.0, 1.0));

        vec3 alb = soilA * grassTint;
        if(rawPath > 0.005){
          float pathEdgeN = fbm2D2(vWorldPos.xz * 0.34) * 0.58 + vnoise(vWorldPos.xz * 1.75) * 0.42;
          float overgrow = meadowPatch;
          float tuftCreep = smoothstep(0.54, 0.84, vnoise(vWorldPos.xz * 1.25)) * (1.0 - smoothstep(0.58, 0.94, rawPath));
          float pathFadeSlope = 1.0 - smoothstep(0.24, 0.44, slope);
          float pathFadeWater = smoothstep(0.18, 0.76, vWorldPos.y);
          pathMask = smoothstep(0.16, 0.66, rawPath + (pathEdgeN - 0.48) * 0.36 - smoothstep(0.44, 0.80, overgrow) * 0.22) * (1.0 - tuftCreep * 0.40) * pathFadeSlope * pathFadeWater;
          float pathCore = smoothstep(0.42, 0.88, rawPath + (pathEdgeN - 0.5) * 0.18) * pathFadeSlope * pathFadeWater;
          // Neutral soil luminance so dirt paths inherit ground texture without green turf tinting
          float soilLum = dot(soilA, vec3(0.299, 0.587, 0.114));
          float pathGrit = 0.86 + 0.28 * vnoise(vWorldPos.xz * 7.8) + 0.14 * smoothstep(0.68, 0.92, vnoise(vWorldPos.xz * 19.0));
          float soilGrain = 0.62 + 0.95 * soilLum;
          vec3 pathTerr = vec3(0.44, 0.36, 0.25) * soilGrain * pathGrit;
          vec3 pathGlade = vec3(0.30, 0.23, 0.16) * soilGrain * pathGrit;
          vec3 pathBay = vec3(0.40, 0.37, 0.31) * soilGrain * pathGrit;
          vec3 pathSpires = vec3(0.46, 0.45, 0.44) * soilGrain * pathGrit;
          vec3 pathCol = mix(pathTerr, pathGlade, clamp(vBiome.y, 0.0, 1.0));
          pathCol = mix(pathCol, pathBay, clamp(vBay * 1.25, 0.0, 1.0));
          pathCol = mix(pathCol, pathSpires, clamp(vSpires * 1.2, 0.0, 1.0));
          pathCol *= mix(1.0, 0.84, pathCore * 0.55);
          alb = mix(alb, pathCol, clamp(pathMask * 0.80, 0.0, 0.84));
        }

        // Luminous ivory-cream sand flats & pale travertine mineral pool rims
        vec3 ivorySand = vec3(0.84, 0.80, 0.68) * (0.94 + 0.12 * macro);
        vec3 travertineBed = vec3(0.76, 0.84, 0.80) * (0.94 + 0.12 * macro);
        vec3 shoreSand = mix(ivorySand, travertineBed, smoothstep(0.25, 0.75, vBiome.y));
        alb = mix(alb, shoreSand, sandM);

        // Gate triplanar rock fetches behind slope/wall masks to save 6+ texture samples per flat meadow pixel
        float rockM = smoothstep(0.22, 0.50, slope);
        float wallMask = smoothstep(0.22, 0.52, vBiome.x) * smoothstep(0.16, 0.28, slope) * (1.0 - smoothstep(0.55, 0.75, slope)) * (1.0 - sandM);
        vec3 rockA = vec3(0.52, 0.50, 0.46);
        if(rockM > 0.005 || wallMask > 0.005){
          vec3 rockMacro = triplanarCol(uRockAlb, vWorldPos + vec3(17.3, 9.1, -11.7), N, 0.036);
          vec3 rockBase = rockMacro;
          if(dist < 220.0){
            vec3 rockDetail = triplanarCol(uRockAlb, vWorldPos, N, 0.13);
            rockBase = mix(rockDetail, rockMacro, mix(0.45, 1.0, smoothstep(140.0, 220.0, dist)));
          }
          vec3 valleyRock = rockBase * vec3(0.86, 0.82, 0.74);
          rockA = valleyRock;
          if(vBay > 0.01){
            float basaltCol = 0.78 + 0.28 * abs(sin(vnoise(vWorldPos.xz * 1.4) * 9.42));
            vec3 wetBasalt = rockBase * vec3(0.24, 0.28, 0.35) * basaltCol;
            vec3 coastalCrag = rockBase * vec3(0.78, 0.67, 0.50) * (0.86 + 0.28 * vnoise(vWorldPos.xz * 0.35 + vWorldPos.y * 0.18));
            vec3 basaltRock = mix(wetBasalt, coastalCrag, smoothstep(2.8, 12.5, vWorldPos.y));
            rockA = mix(rockA, basaltRock, clamp(vBay * 1.4, 0.0, 1.0));
          }
          if(vSpires > 0.01){
            float streak = fbm2D2(vec2(vWorldPos.x * 0.085 + vWorldPos.z * 0.085, vWorldPos.y * 0.022));
            float crevice = fbm2D2(vWorldPos.xz * 0.028 + vWorldPos.y * 0.035);
            float strataBand = 0.72 + 0.28 * sin(vWorldPos.y * 0.18 + crevice * 5.0);
            float cragAO = mix(0.58, 1.08, clamp(streak * 0.52 + crevice * 0.48, 0.0, 1.0)) * mix(0.84, 1.06, strataBand);
            vec3 weatherCol = mix(vec3(0.62, 0.68, 0.78), vec3(1.06, 1.02, 0.94), clamp(streak * 0.65 + crevice * 0.45, 0.0, 1.0));
            vec3 limestoneRock = rockBase * vec3(0.96, 0.94, 0.90) * weatherCol * cragAO;
            rockA = mix(rockA, limestoneRock, clamp(vSpires * 1.35, 0.0, 1.0));
          }
          if(wallMask > 0.01){
            float course = 0.84 + 0.16 * smoothstep(0.0, 0.18, abs(fract(vWorldPos.y * 2.4 + vnoise(vWorldPos.xz * 0.6) * 0.18) - 0.5));
            float block = 0.88 + 0.24 * vnoise(vWorldPos.xz * 1.8 + vWorldPos.y * 1.4);
            vec3 dryStone = vec3(0.72, 0.65, 0.52) * course * block;
            dryStone = mix(dryStone, vec3(0.28, 0.42, 0.20), smoothstep(0.55, 0.82, vnoise(vWorldPos.xz * 0.45)) * 0.32);
            rockA = mix(rockA, dryStone, wallMask * 0.88);
          }
        }

        // Glade warm travertine pool rim stone
        float travRim = smoothstep(0.30, 0.70, vBiome.y) * smoothstep(0.0, 0.9, vWorldPos.y) * (1.0 - smoothstep(0.4, 1.2, vWorldPos.y));
        alb = mix(alb, vec3(0.78, 0.76, 0.68), travRim * 0.65);

        alb = mix(alb, rockA, rockM);
        alb = mix(alb, vec3(0.84, 0.87, 0.92), snowM);

        // Micro-Normal Perturbation (Soil + Dual-Scale Triplanar Rock Normals + Distant Mountain Macro-Relief)
        float nFade = 1.0 - smoothstep(18.0, 82.0, dist);
        if(nFade > 0.01){
          vec4 soilNR = mix(texture(uSoilNR, uv), texture(uSoilNR, uv*0.37 + 0.41), 0.45);
          vec3 tSoil = soilNR.rgb * 2.0 - 1.0;
          vec3 soilPert = vec3(tSoil.x, 0.0, tSoil.y) * 0.46 * (1.0 - sandM * 0.85);
          vec3 rockPert = vec3(0.0);
          if(rockM > 0.005){
            vec3 rockPertD = triplanarNormal(uRockNR, vWorldPos, N, 0.13);
            vec3 rockPertM = triplanarNormal(uRockNR, vWorldPos + vec3(17.3, 9.1, -11.7), N, 0.036);
            rockPert = mix(rockPertD, rockPertM, 0.42) * 0.86;
          }
          N = normalize(N + mix(soilPert, rockPert, rockM) * nFade);
        }
        float macroFade = 1.0 - smoothstep(450.0, 1400.0, dist);
        if(macroFade > 0.01 && (rockM > 0.05 || vSpires > 0.15 || vWorldPos.y > 42.0)){
          vec2 mp = vWorldPos.xz * 0.022 + vec2(0.0, vWorldPos.y * 0.015);
          vec3 g1 = vnoiseGrad(mp);
          vec3 g2 = vnoiseGrad(mp * 2.03 + vec2(11.7, -7.3));
          float h0 = g1.x * 0.67 + g2.x * 0.33;
          vec2 grad = g1.yz * 0.67 + g2.yz * 0.67;
          float strata = sin(vWorldPos.y * 0.12 + h0 * 4.2) * 0.22;
          vec3 mPert = vec3(-grad.x * 0.28, strata, -grad.y * 0.28);
          float cliffW = clamp(rockM * 1.15 + vSpires * 0.45, 0.0, 1.0);
          N = normalize(N + mPert * cliffW * macroFade * 0.72);
        }

        // Shoreline & Rain Wetness + Animated Swash + Flat-Ground Puddles
        float swash = sin(uTime * 1.45 + vWorldPos.x * 0.18 + vWorldPos.z * 0.14) * 0.14;
        float shoreWet = 1.0 - smoothstep(-0.25, 0.55 + swash, vWorldPos.y);
        float wet = clamp(max(shoreWet, uWetness * (1.0 - snowM * 0.85)), 0.0, 1.0);
        alb *= mix(1.0, 0.72, wet);
        float rough = mix(mix(0.84, 0.72, rockM), 0.14, wet);
        rough = mix(rough, 0.91, pathMask * 0.55 * (1.0 - wet));
        float geomNy = normalize(vNorm).y;
        if(uWetness > 0.2 && geomNy > 0.96 && snowM < 0.5){
          float pNoise = fbm2D(vWorldPos.xz * 0.18);
          float puddle = smoothstep(0.56, 0.74, pNoise) * smoothstep(0.96, 0.985, geomNy) * smoothstep(0.2, 0.55, uWetness) * (1.0 - snowM);
          N = normalize(mix(N, vec3(0.0, 1.0, 0.0), puddle * 0.92));
          if(uRain > 0.04 && puddle > 0.05 && dist < 32.0){
            vec2 rCell = floor(vWorldPos.xz * 1.6), rF = fract(vWorldPos.xz * 1.6) - 0.5;
            float ph = fract(uTime * 1.7 + hash12(rCell));
            float ring = sin((length(rF) - ph * 0.48) * 44.0) * exp(-abs(length(rF) - ph * 0.48) * 14.0) * (1.0 - ph);
            N = normalize(N + vec3(rF.x, 0.0, rF.y) * ring * uRain * puddle * 1.3 * (1.0 - smoothstep(16.0, 32.0, dist)));
          }
          rough = mix(rough, 0.04, puddle);
          alb *= mix(1.0, 0.72, puddle);
        }
        rough = mix(rough, 0.58, snowM);

        // Shallow Underwater Caustics
        if(vWorldPos.y < 0.05){
          float caust = pow(vnoise(vWorldPos.xz * 1.45 + vec2(uTime*0.65, -uTime*0.48)), 2.4);
          alb += uSunCol * caust * 0.30 * smoothstep(-3.2, -0.05, vWorldPos.y);
        }

        float sh = (dist < 76.0 ? sampleShadow(vWorldPos, N) : 1.0) * evalCloudShadow(vWorldPos, uTime);
        float sunHit = clamp(max(dot(N, uSunDir), 0.0) * sh, 0.0, 1.0);
        float grassMask = (1.0 - rockM) * (1.0 - sandM) * (1.0 - snowM) * (1.0 - pathMask * 0.90);
        vec3 warmGrassHi = mix(vec3(0.95, 1.00, 0.90), vec3(1.28, 1.16, 0.56), mix(1.0, uProvincePower.x, clamp(vBiome.x, 0.0, 1.0)));
        alb = mix(alb, alb * mix(vec3(0.68, 0.92, 0.78), warmGrassHi, smoothstep(0.08, 0.62, sunHit)), grassMask * (1.0 - uTrueSight));
        if(uTrueSight > 0.001){
          float ashN = fbm2D2(vWorldPos.xz * 0.032 + vec2(1.7, -3.4));
          float sulfStreak = smoothstep(0.56, 0.80, fbm2D(vWorldPos.xz * 0.045 + vec2(3.7, -2.1)));
          float gritN = 0.82 + 0.34 * vnoise(vWorldPos.xz * 1.85);
          vec3 basaltAsh = mix(vec3(0.12, 0.115, 0.11), vec3(0.21, 0.19, 0.16), ashN) * gritN;
          vec3 sulfCol = vec3(0.46, 0.34, 0.14) * gritN;
          vec3 barrenSoil = mix(basaltAsh, sulfCol, sulfStreak * (1.0 - sandM * 0.55));
          vec3 cliffBasalt = mix(vec3(0.11, 0.105, 0.10), vec3(0.22, 0.19, 0.15), clamp(vnoise(vWorldPos.xz * 0.14 + vWorldPos.y * 0.12), 0.0, 1.0)) * gritN;
          vec3 ironScree = mix(vec3(0.24, 0.21, 0.19), vec3(0.36, 0.32, 0.28), ashN);
          vec3 barrenRock = mix(cliffBasalt, ironScree, clamp(vSpires * 1.15, 0.0, 1.0));
          vec3 barrenAlb = mix(barrenSoil, barrenRock, clamp(rockM + wallMask * 0.7, 0.0, 1.0));
          barrenAlb = mix(barrenAlb, vec3(0.17, 0.16, 0.13) * gritN, sandM * 0.85);
          float highAshFrost = snowM * smoothstep(105.0, 155.0, vWorldPos.y);
          barrenAlb = mix(barrenAlb, vec3(0.56, 0.54, 0.50), highAshFrost * 0.72);
          barrenAlb *= mix(1.0, 0.72, wet);
          alb = mix(alb, barrenAlb, uTrueSight);
          rough = mix(rough, mix(0.88, 0.42, wet * 0.85), uTrueSight * 0.75);
        }
        vec3 direct = evalPBR(N, V, uSunDir, alb, rough, uSunCol * sh);
        if(uPulseWave.w > 0.001){
          float pDist = length(vWorldPos.xz - uPulseWave.xy);
          float ring = exp(-pow((pDist - uPulseWave.z) / 11.0, 2.0)) * uPulseWave.w;
          vec3 pCol = length(uPulseColor) > 0.01 ? uPulseColor : vec3(1.55, 1.15, 0.42);
          direct += pCol * ring * 0.75;
        }

        // Subtle Snow Glint
        if(snowM > 0.4 && dist < 38.0 && sh > 0.2){
          float glint = pow(hash12(floor(vWorldPos.xz * 36.0 + vnoise(vWorldPos.xz * 3.5) * 0.65)), 14.0) * max(dot(reflect(-uSunDir, N), V), 0.0);
          direct += uSunCol * glint * snowM * 1.6 * (1.0 - dist / 38.0);
        }

        vec3 amb = evalAmbientIBL(N, V, alb, rough, vAO);
        vec3 pts = evalPointLights(vWorldPos, N, V, alb, rough);
        vec3 col = applyAtmosphereFog(direct + amb + pts, vWorldPos, 1.0);
        float lockedMask = 0.0;
        if(uUnlockedStage < 2.999){
          float lockG = 1.0 - smoothstep(0.0, 1.0, uUnlockedStage);
          float lockB = 1.0 - smoothstep(1.0, 2.0, uUnlockedStage);
          float lockS = 1.0 - smoothstep(2.0, 3.0, uUnlockedStage);
          float mistBreak = 0.72 + 0.28 * fbm2D2(vWorldPos.xz * 0.018);
          lockedMask = smoothstep(0.18, 0.52, vBiome.y * lockG + vBay * lockB + vSpires * lockS) * mistBreak;
          lockedMask *= (1.0 - smoothstep(38.0, 92.0, vWorldPos.y));
        }
        col = applyLockedMistVeil(col, lockedMask);
        fragColor = vec4(col, 1.0);
        fragOcc = vec4(0.0, 0.0, 0.0, 1.0);
      }
    `,
      "",
      GLSL_NOISE + GLSL_ATMO_PBR + GLSL_SHADOW,
    );

    // 3. Instanced Props (Wrap Lighting, Richer Foliage SSS, Hemisphere IBL)
    progs.prop = createProgram(
      gl,
      `
      layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNorm; layout(location=2) in vec2 aUV;
      layout(location=3) in float aAO; layout(location=4) in float aSway;
      layout(location=5) in vec4 aInstPosScale; layout(location=6) in vec4 aInstMeta;
      uniform mat4 uViewProj; uniform vec3 uPlayerPos; uniform float uTime, uWind, uLeanAmt, uFadeDist, uTrueSight, uPropFlora; uniform int uMatType;
      out vec3 vWorldPos, vNorm; out vec2 vUV; out float vAO, vTint, vPartId, vEmissive, vSeed, vLocalY;
      void main(){
        vec3 lp = aPos;
        vec3 ln = aNorm;
        if(uMatType == 0){
          lp.y *= 0.82 + fract(aInstMeta.z * 37.3) * 0.36;
        }
        if(uMatType == 3 && ((lp.y > 4.55) || (lp.y > 0.95 && lp.y < 2.05))){
          lp.y += sin(uTime * 2.1 + aInstMeta.z * 6.28318) * 0.08;
        }
        if(uMatType == 13){
          if(aSway < -4.5 && aSway > -5.5 && aInstMeta.w > 0.5){
            lp = vec3(0.0);
          } else if(aSway < -5.5){
            float spinAng = aInstMeta.w > 0.5
              ? (uTime * (2.6 + uWind * 3.8) + aInstMeta.z * 6.28318)
              : (sin(uTime * 11.0 + aInstMeta.z * 9.0) * 0.028);
            float cs = cos(spinAng), sn = sin(spinAng);
            lp.xz = vec2(lp.x * cs - lp.z * sn, lp.x * sn + lp.z * cs);
            ln.xz = vec2(ln.x * cs - ln.z * sn, ln.x * sn + ln.z * cs);
          }
        }
        if(uMatType == 9 && aSway < -0.5 && aSway > -1.5 && aInstMeta.w > 0.5){
          lp = vec3(0.0);
        }
        if(uMatType == 14 && aSway < -2.5){
          float turnAng = (1.0 - clamp(aInstMeta.w, 0.0, 1.0)) * 1.65;
          float cs = cos(turnAng), sn = sin(turnAng);
          lp.xz = vec2(lp.x * cs - lp.z * sn, lp.x * sn + lp.z * cs);
          ln.xz = vec2(ln.x * cs - ln.z * sn, ln.x * sn + ln.z * cs);
        }
        if(uMatType == 18){
          if(aInstMeta.y >= 0.5){
            if(aSway < -5.5 && aInstMeta.z < 0.45){
              lp = vec3(0.0);
            } else {
              float moveAmt = clamp(aInstMeta.w, 0.0, 1.0);
              float grazeAmt = clamp(-aInstMeta.w, 0.0, 1.0);
              if(aSway < -3.5 && aSway > -5.5 && moveAmt > 0.01){
                float legSide = aSway < -4.5 ? -1.0 : 1.0;
                float stride = sin(uTime * (4.6 + moveAmt * 4.4) + aInstMeta.z * 21.0) * moveAmt * 0.28 * legSide;
                float zp = lp.z > 0.0 ? 0.32 : -0.34;
                float dy = lp.y - 0.72, dz = lp.z - zp;
                float cs = cos(stride), sn = sin(stride);
                lp.y = 0.72 + dy * cs - dz * sn;
                lp.z = zp + dy * sn + dz * cs;
                float ny = ln.y * cs - ln.z * sn, nz = ln.y * sn + ln.z * cs;
                ln.y = ny; ln.z = nz;
              }
              if((aSway < -2.5 && aSway > -3.5) || aSway < -5.5){
                float nod = grazeAmt * (1.22 + 0.12 * sin(uTime * 1.4 + aInstMeta.z * 11.0)) + sin(uTime * 1.1 + aInstMeta.z * 7.0) * 0.03;
                float dy = lp.y - 0.88, dz = lp.z - 0.32;
                float cs = cos(nod), sn = sin(nod);
                lp.y = 0.88 + dy * cs - dz * sn;
                lp.z = 0.32 + dy * sn + dz * cs;
                float ny = ln.y * cs - ln.z * sn, nz = ln.y * sn + ln.z * cs;
                ln.y = ny; ln.z = nz;
              }
            }
          } else {
            float hopAmt = clamp(aInstMeta.w, 0.0, 1.0);
            if(hopAmt > 0.01){
              float pitch = sin(uTime * 10.0 + aInstMeta.z * 17.0) * 0.16 * hopAmt;
              float cs = cos(pitch), sn = sin(pitch);
              float dy = lp.y - 0.14;
              lp.y = 0.14 + dy * cs - lp.z * sn;
              lp.z = dy * sn + lp.z * cs;
            } else if(aSway < -2.5 && aSway > -3.5){
              lp.y += sin(uTime * 2.2 + aInstMeta.z * 19.0) * 0.008;
            }
          }
        }
        if(uMatType == 19){
          if(aSway < -1.5 && aSway > -3.5){
            float side = aSway < -2.5 ? 1.0 : -1.0;
            float ang = ((0.18 + 0.82 * aInstMeta.w) * sin(uTime * (9.5 + aInstMeta.z * 4.2) + aInstMeta.z * 31.0) + 0.28) * side;
            float cs = cos(ang), sn = sin(ang);
            lp.xy = vec2(lp.x * cs - lp.y * sn, lp.x * sn + lp.y * cs);
            ln.xy = vec2(ln.x * cs - ln.y * sn, ln.x * sn + ln.y * cs);
          } else if(aSway < -4.5){
            float side = aSway < -5.5 ? 1.0 : -1.0;
            float ang = sin(uTime * 28.0 + aInstMeta.z * 40.0) * 0.26 * aInstMeta.w * side;
            float cs = cos(ang), sn = sin(ang);
            lp.xy = vec2(lp.x * cs - lp.y * sn, lp.x * sn + lp.y * cs);
            ln.xy = vec2(ln.x * cs - ln.y * sn, ln.x * sn + ln.y * cs);
          }
        }
        float bobY = 0.0, bobRoll = 0.0;
        if(uMatType == 6){
          float ph = aInstPosScale.x * 0.17 + aInstPosScale.z * 0.13;
          bobY = sin(uTime * 1.65 + ph) * 0.16;
          bobRoll = sin(uTime * 1.25 + ph * 1.3) * 0.09;
          lp = vec3(lp.x*cos(bobRoll) - lp.y*sin(bobRoll), lp.x*sin(bobRoll) + lp.y*cos(bobRoll), lp.z);
        }
        mat3 R;
        if(uMatType == 11){
          vec3 up = normalize(vec3(aInstMeta.y, sqrt(max(0.01, 1.0 - aInstMeta.y * aInstMeta.y - aInstMeta.z * aInstMeta.z)), aInstMeta.z));
          vec3 yawFwd = vec3(-sin(aInstMeta.x), 0.0, cos(aInstMeta.x));
          vec3 rawRight = cross(up, yawFwd);
          vec3 right = length(rawRight) > 1e-4 ? normalize(rawRight) : vec3(1.0, 0.0, 0.0);
          vec3 fwd = cross(right, up);
          R = mat3(right, up, fwd);
        } else {
          R = instBasis(aInstMeta.x, uLeanAmt, aInstMeta.z);
        }
        float floraScale = 1.0;
        if(uPropFlora > 0.5 && uTrueSight > 0.001){
          floraScale = 1.0 - smoothstep(0.05, 0.90, uTrueSight);
          lp *= floraScale;
        }
        vec3 wp = aInstPosScale.xyz + vec3(0.0, bobY * floraScale, 0.0) + (R * lp) * aInstPosScale.w;
        wp = applyWindSway(wp, aInstPosScale.xyz, max(aSway, 0.0) * floraScale, uTime, uWind);
        if(aSway > 0.01 && uFadeDist > 1.0){
          vec2 dp = wp.xz - uPlayerPos.xz; float d = length(dp);
          if(d < 1.85 && abs(wp.y - uPlayerPos.y) < 2.2){
            float push = smoothstep(1.85, 0.15, d) * aSway * 0.92;
            wp.xz += (dp / max(d, 0.05)) * push;
            wp.y -= push * 0.36;
          }
        }
        vWorldPos = wp; vNorm = normalize(R * ln); vUV = aUV;
        vAO = aAO; vTint = aInstMeta.y; vPartId = aSway; vEmissive = aInstMeta.w; vSeed = aInstMeta.z; vLocalY = lp.y * aInstPosScale.w;
        gl_Position = uViewProj * vec4(wp, 1.0);
      }
    `,
      `
      uniform sampler2D uAlbTex, uNRTex;
      uniform int uAlphaTest, uHasNR, uMatType;
      uniform float uFadeDist, uMinFadeDist, uGlowIntensity, uWetness, uTime;
      uniform vec4 uProvincePower, uPulseWave, uSubsystems;
      uniform vec3 uPulseColor;
      in vec3 vWorldPos, vNorm; in vec2 vUV; in float vAO, vTint, vPartId, vEmissive, vSeed, vLocalY;
      layout(location=0) out vec4 fragColor; layout(location=1) out vec4 fragOcc;
      vec3 perturbNormal(vec3 N, vec3 p, vec2 uv, vec3 mapN, float str){
        vec3 dp1 = dFdx(p), dp2 = dFdy(p); vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
        vec3 dp2p = cross(dp2, N), dp1p = cross(N, dp1);
        vec3 T = dp2p * duv1.x + dp1p * duv2.x, B = dp2p * duv1.y + dp1p * duv2.y;
        float inv = inversesqrt(max(dot(T,T), dot(B,B)) + 1e-6);
        return normalize(mat3(T*inv, B*inv, N) * normalize(vec3(mapN.xy * str, mapN.z)));
      }
      void main(){
        float dist = length(uCamPos - vWorldPos);
        if(uFadeDist > 1.0){
          float fade = 1.0 - smoothstep(uFadeDist * 0.72, uFadeDist, dist);
          if(uMinFadeDist > 1.0) fade *= smoothstep(uMinFadeDist, uMinFadeDist + 26.0, dist);
          if(fade < hash12(gl_FragCoord.xy)) discard;
        } else if(uMinFadeDist > 1.0){
          float fade = smoothstep(uMinFadeDist, uMinFadeDist + 26.0, dist);
          if(fade < hash12(gl_FragCoord.xy)) discard;
        }
        float lockedMask = evalTerritoryLockedMask(vWorldPos.xz) * (1.0 - smoothstep(42.0, 96.0, vWorldPos.y));
        float nightGlow = smoothstep(0.14, -0.02, uSunDir.y);
        if(uMatType == 2){
          float awake = max(max(clamp(uSubsystems.w, 0.0, 1.0), step(0.5, vEmissive)), nightGlow * 0.78);
          vec3 N = normalize(vNorm);
          vec3 V = normalize(uCamPos - vWorldPos);
          float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
          vec3 darkGlass = vec3(0.08, 0.10, 0.13) + uSkyHorizon * (0.04 + 0.14 * fres);
          if(awake < 0.05){
            fragColor = vec4(applyLockedMistVeil(applyAtmosphereFog(darkGlass, vWorldPos, 0.85), lockedMask), 1.0);
            fragOcc = vec4(0.0); return;
          }
          float fade = smoothstep(0.05, 1.0, awake);
          vec3 warmGlow = vec3(2.9, 1.72, 0.72) * uGlowIntensity;
          vec3 eCol = mix(darkGlass, warmGlow, fade);
          fragColor = vec4(applyLockedMistVeil(applyAtmosphereFog(eCol, vWorldPos, mix(0.85, 0.6, fade)), lockedMask), 1.0);
          fragOcc = vec4(warmGlow * fade * 0.25 * (1.0 - lockedMask * 0.88), 1.0); return;
        }
        if(uMatType == 3){
          if(vEmissive <= 0.5){
            vec3 N = normalize(vNorm);
            vec3 V = normalize(uCamPos - vWorldPos);
            vec3 inertAlb = vec3(0.16, 0.19, 0.21);
            float sh = (dist < 76.0 ? sampleShadow(vWorldPos, N) : 1.0) * evalCloudShadow(vWorldPos, uTime);
            vec3 lit = evalPBR(N, V, uSunDir, inertAlb, 0.88, uSunCol * sh) + evalAmbientIBL(N, V, inertAlb, 0.88, vAO * 0.75);
            fragColor = vec4(applyLockedMistVeil(applyAtmosphereFog(lit, vWorldPos, 1.0), lockedMask), 1.0);
            fragOcc = vec4(0.0); return;
          }
          vec3 eCol = vec3(3.1, 2.25, 0.72);
          fragColor = vec4(applyLockedMistVeil(applyAtmosphereFog(eCol, vWorldPos, 0.5), lockedMask), 1.0);
          fragOcc = vec4(eCol * 0.3 * (1.0 - lockedMask * 0.88), 1.0); return;
        }
        if(uMatType == 5){
          float tele = max(clamp(uSubsystems.z, 0.0, 1.0), nightGlow * 0.85);
          vec3 N = normalize(vNorm);
          vec3 V = normalize(uCamPos - vWorldPos);
          float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
          vec3 coldGlass = vec3(0.14, 0.17, 0.20) + mix(uSkyHorizon, uSkyZenith, 0.4) * (0.05 + 0.22 * fres);
          if(tele < 0.05){
            fragColor = vec4(applyLockedMistVeil(applyAtmosphereFog(coldGlass, vWorldPos, 0.85), lockedMask), 1.0);
            fragOcc = vec4(0.0); return;
          }
          float fade = smoothstep(0.05, 1.0, tele);
          vec3 warmLamp = vec3(3.6, 2.85, 1.65) * max(uGlowIntensity, 1.1);
          vec3 eCol = mix(coldGlass, warmLamp, fade);
          fragColor = vec4(applyLockedMistVeil(applyAtmosphereFog(eCol, vWorldPos, mix(0.85, 0.42, fade)), lockedMask), 1.0);
          fragOcc = vec4(warmLamp * fade * 0.4 * (1.0 - lockedMask * 0.88), 1.0); return;
        }

        vec3 V = normalize(uCamPos - vWorldPos);
        vec4 tex = texture(uAlbTex, vUV);
        if(uAlphaTest == 1){
          if(uFadeDist < 500.0){
            vec3 gN = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
            float edgeFade = smoothstep(0.015, 0.09, abs(dot(gN, V)));
            if(tex.a * edgeFade < 0.30) discard;
          } else if(tex.a < 0.32) {
            discard;
          }
        }
        vec3 alb = tex.rgb;
        float rough = 0.82, nStr = 0.82;

        if(uAlphaTest == 1){
          if(uFadeDist > 500.0){
            if(vEmissive > 0.5){
              alb *= mix(vec3(0.76, 0.94, 0.72), vec3(0.94, 0.92, 0.64), clamp(vTint, 0.0, 1.0) * 0.65);
            } else if(vTint > 0.58){
              alb *= mix(vec3(1.0), vec3(1.16, 0.92, 0.54), (vTint - 0.58) * 1.3);
            }
          } else if(vEmissive > 0.5){
            alb *= mix(vec3(0.76, 1.00, 0.72), vec3(1.14, 1.04, 0.62), clamp(vTint, 0.0, 1.0));
          } else if(uFadeDist > 1.0 && vTint > 0.75){
            vec3 gGold = mix(vec3(1.05, 1.02, 0.68), vec3(1.42, 1.12, 0.44), smoothstep(0.75, 0.98, vTint));
            vec3 gQuiet = vec3(0.82, 0.87, 0.75);
            alb *= mix(gQuiet, gGold, uProvincePower.x);
          } else {
            vec3 warmGold = vec3(1.42, 0.96, 0.42);
            if(vTint > 0.58) alb *= mix(vec3(1.0), warmGold, (vTint - 0.58) * 1.9);
          }
        }
        if(uAlphaTest == 1 || uMatType == 0 || uMatType == 8){
          float hShift = (fract(vSeed * 13.7) - 0.5) * 0.16;
          float bShift = 1.0 + (fract(vSeed * 29.3) - 0.5) * 0.18;
          alb *= vec3(1.0 + hShift, 1.0 + hShift * 0.35, 1.0 - hShift) * bShift;
          if(uAlphaTest == 0 && uMatType == 0 && vEmissive > 0.5){
            float lenticel = smoothstep(0.80, 0.94, vnoise(vec2(vUV.x * 3.0, vWorldPos.y * 4.5)));
            float barkGrain = 0.88 + 0.18 * vnoise(vWorldPos.xz * 2.5 + vWorldPos.y * 1.6);
            alb = mix(vec3(0.84, 0.86, 0.84) * barkGrain, vec3(0.38, 0.36, 0.34), lenticel * 0.55);
            if(vLocalY < 0.75){
              float rootMoss = (1.0 - smoothstep(0.0, 0.75, vLocalY)) * (0.55 + 0.45 * vnoise(vWorldPos.xz * 3.2)) * (1.0 - uTrueSight);
              alb = mix(alb, vec3(0.24, 0.42, 0.22), rootMoss * 0.62);
            }
            rough = 0.78;
          } else if(uAlphaTest == 0 && uMatType == 8){
            vec3 basaltB = alb * vec3(0.26, 0.30, 0.37);
            vec3 limeB = alb * vec3(1.16, 1.13, 1.06);
            alb = mix(basaltB, limeB, smoothstep(0.2, 0.78, vTint));
            float rockCrack = 0.72 + 0.34 * fbm2D(vWorldPos.xz * 1.4 + vWorldPos.y * 1.6);
            alb *= rockCrack;
            rough = 0.82; nStr = 1.15;
          } else if(uAlphaTest == 0 && vTint < 0.0){
            alb = mix(alb, vec3(dot(alb, vec3(0.33))) * 1.45, 0.74);
            rough = 0.90;
          }
        }
        if(uMatType == 1 || uMatType == 6){
          if(vPartId < -2.5){
            float plank = 0.84 + 0.16 * sin(vUV.x * 26.0 + vnoise(vWorldPos.xz * 4.0) * 1.5);
            alb = vec3(0.38, 0.24, 0.13) * plank; rough = 0.72; nStr = 0.5;
            if(vWorldPos.y < 0.68){
              float algae = (1.0 - smoothstep(0.15, 0.65, vWorldPos.y)) * (0.65 + 0.35 * vnoise(vWorldPos.xz * 5.5 + vWorldPos.y * 4.0));
              alb = mix(alb, vec3(0.12, 0.26, 0.16), algae * 0.68);
              rough = mix(rough, 0.32, algae * 0.55);
            }
          } else if(vPartId < -1.5){
            float n = vnoise(vWorldPos.xz * 2.8 + vWorldPos.y * 2.8);
            float course = 0.88 + 0.12 * smoothstep(0.0, 0.16, abs(fract(vWorldPos.y * 2.5) - 0.5));
            alb = vec3(0.56, 0.54, 0.49) * (0.82 + 0.28 * n) * course; rough = 0.84; nStr = 0.85;
          } else if(vPartId < -0.5){
            float sh = fract(vUV.y * 10.0);
            float tileWave = 0.90 + 0.10 * sin(vUV.x * 42.0);
            alb = vec3(0.74, 0.46, 0.34) * (0.85 + 0.20 * smoothstep(0.0, 0.15, sh)) * tileWave; rough = 0.72; nStr = 0.6;
          } else if(uMatType == 1){
            vec2 wallP = abs(vNorm.x) > 0.5 ? vWorldPos.zy : vWorldPos.xy;
            float ivyNoise = vnoise(vec2(wallP.x * 1.15, vLocalY * 0.65)) * 0.65 + vnoise(vec2(wallP.x * 3.4, vLocalY * 2.4)) * 0.35;
            float ivyMask = smoothstep(0.54, 0.76, ivyNoise) * (1.0 - smoothstep(0.95, 2.5, vLocalY)) * smoothstep(0.08, 0.38, vLocalY);
            float blossom = smoothstep(0.84, 0.95, vnoise(wallP * 6.2));
            vec3 ivyCol = mix(vec3(0.18, 0.40, 0.16), vec3(0.94, 0.92, 0.82), blossom);
            alb = mix(alb, ivyCol, ivyMask * 0.85);
            rough = mix(rough, 0.74, ivyMask * 0.5);
            if(uSubsystems.y > 0.05 && abs(vNorm.y) < 0.5){
              float optVis = smoothstep(0.05, 0.85, uSubsystems.y) * 0.45;
              float hSpan = step(0.08, vUV.x) * step(vUV.x, 0.92);
              float ruleTop = step(0.115, vUV.y) * step(vUV.y, 0.128);
              float ruleBot = step(0.232, vUV.y) * step(vUV.y, 0.245);
              vec2 gUv = vec2((vUV.x - 0.12) * 18.0, (vUV.y - 0.145) / 0.07);
              float inGlyphBand = step(0.12, vUV.x) * step(vUV.x, 0.56) * step(0.0, gUv.y) * step(gUv.y, 1.0);
              vec2 cId = floor(gUv);
              vec2 cf = fract(gUv);
              float cellPad = step(0.16, cf.x) * step(cf.x, 0.84);
              float stroke = max(step(cf.x, 0.34) + step(0.66, cf.x), max(step(cf.y, 0.22) + step(0.78, cf.y), step(abs(cf.y - 0.5), 0.11)));
              float segKeep = step(0.40, vnoise(vec2(cId.x * 1.9 + floor(cf.y * 3.0) * 3.1, floor(cf.x * 2.0) * 2.7 + floor(vSeed * 11.0))));
              float isDash = step(3.5, cId.x) * step(cId.x, 4.5);
              float glyph = inGlyphBand * cellPad * mix(clamp(stroke, 0.0, 1.0) * segKeep, step(abs(cf.y - 0.5), 0.11) * step(0.25, cf.x) * step(cf.x, 0.75), isDash);
              float ticks = step(0.42, fract(vUV.x * 46.0)) * step(0.35, vnoise(vec2(floor(vUV.x * 46.0) * 1.3, 4.7))) * step(0.64, vUV.x) * step(vUV.x, 0.88) * step(0.15, vUV.y) * step(vUV.y, 0.21);
              float wear = smoothstep(0.28, 0.72, vnoise(vUV * 26.0 + vWorldPos.xz * 0.9));
              float stencilMask = clamp((ruleTop + ruleBot) * hSpan * 0.65 + glyph + ticks, 0.0, 1.0) * wear * (1.0 - ivyMask * 0.85);
              alb = mix(alb, vec3(0.11, 0.16, 0.19), stencilMask * optVis);
            }
          } else if(uMatType == 6){
            alb = vec3(0.95, 0.92, 0.86); rough = 0.82; nStr = 0.2;
          }
        }
        if(uMatType == 7){
          vec3 regStone = vTint < 0.30
            ? vec3(0.86, 0.78, 0.64)
            : vTint < 0.58
              ? vec3(0.70, 0.84, 0.76)
              : vTint < 0.82
                ? vec3(0.56, 0.60, 0.66)
                : vec3(0.86, 0.89, 0.94);
          alb = mix(alb * regStone * 1.25, regStone, 0.32);
          rough = 0.82;
        }
        if(uMatType == 4){
          if(vPartId < -1.5){ alb = vec3(0.22, 0.24, 0.26); rough = 0.38; nStr = 0.35; }
          else {
            float band = smoothstep(0.46, 0.54, fract(vUV.y * 0.62));
            alb = mix(vec3(0.92, 0.90, 0.85), vec3(0.84, 0.74, 0.54), band * 0.45); rough = 0.76;
          }
        }
        float conduitGlow = 0.0;
        vec3 forageEmit = vec3(0.0);
        if(uMatType == 9){
          if(vPartId < -2.5){
            float stonePick = fract(sin(dot(floor(vWorldPos.xz * 3.0), vec2(12.9898, 78.233))) * 43758.5453);
            vec3 pCol = stonePick < 0.34 ? vec3(0.38, 0.54, 0.66) : stonePick < 0.68 ? vec3(0.76, 0.64, 0.40) : vec3(0.86, 0.85, 0.80);
            alb = pCol; rough = 0.74; nStr = 0.35;
          } else if(vPartId < -1.5){
            float course = 0.86 + 0.14 * smoothstep(0.0, 0.18, abs(fract(vWorldPos.y * 2.6 + vnoise(vWorldPos.xz * 0.8) * 0.14) - 0.5));
            float block = 0.88 + 0.22 * vnoise(vWorldPos.xz * 2.1 + vWorldPos.y * 1.5);
            alb = vec3(0.68, 0.64, 0.56) * course * block;
            float moss = smoothstep(0.58, 0.84, vnoise(vWorldPos.xz * 0.75)) * 0.32;
            alb = mix(alb, vec3(0.30, 0.44, 0.22), moss);
            rough = 0.84; nStr = 0.85;
          } else if(vPartId < -0.5){
            // Sera's glossy blue glass marble resting on the 3rd flat stone of the cairn
            vec3 mN = normalize(vNorm);
            float mFres = pow(1.0 - max(dot(mN, V), 0.0), 2.5);
            alb = mix(vec3(0.08, 0.44, 0.96), vec3(0.45, 0.82, 1.0), mFres * 0.65);
            rough = 0.08; nStr = 0.0;
            forageEmit = vec3(0.05, 0.22, 0.48) * (0.35 + 0.65 * mFres);
          } else if(vEmissive > 0.05){
            float flow = 0.5 + 0.5 * sin(vWorldPos.x * 0.55 + vWorldPos.z * 0.55 - uTime * 3.4);
            alb = mix(vec3(0.54, 0.48, 0.34), vec3(1.18, 0.92, 0.42), 0.35 + 0.65 * flow);
            conduitGlow = 0.45 + 0.75 * flow;
            rough = 0.28; nStr = 0.2;
          } else if(vTint > 0.5){
            // Dedicated 256x256 chalkFace texture (weathered stone + 30..1 tally countdown + star/spiral)
            alb = tex.rgb;
            rough = 0.88; nStr = 0.35;
          } else {
            alb = vec3(0.46, 0.45, 0.41); rough = 0.74; nStr = 0.45;
          }
        }
        if(uMatType == 10){
          if(vPartId > -0.5){
            alb *= vec3(0.62, 0.59, 0.55);
            rough = 0.86; nStr = 0.78;
          } else if(vPartId < -1.5){
            float grain = 0.80 + 0.35 * vnoise(vWorldPos.xz * 7.5 + vWorldPos.y * 5.0);
            alb = vec3(0.095, 0.08, 0.07) * grain;
            rough = 0.92; nStr = 0.45;
            if(vEmissive > 0.01){
              float seam = smoothstep(0.56, 0.82, vnoise(vWorldPos.xz * 12.0 + vWorldPos.y * 9.0));
              conduitGlow = vEmissive * seam * (0.45 + 0.25 * sin(uTime * 7.5 + vWorldPos.x * 4.0));
            }
          } else {
            float ashN = 0.82 + 0.36 * vnoise(vWorldPos.xz * 8.5);
            alb = vec3(0.13, 0.13, 0.14) * ashN;
            rough = 0.96; nStr = 0.25;
            if(vEmissive > 0.01){
              float coal = smoothstep(0.32, 0.76, vnoise(vWorldPos.xz * 9.5 + uTime * 0.15));
              conduitGlow = vEmissive * (0.35 + 0.85 * coal) * (0.85 + 0.15 * sin(uTime * 8.4 + vWorldPos.z * 5.0));
            }
          }
        }
        if(uMatType == 11){
          if(vPartId < -1.5){
            float n = vnoise(vWorldPos.xz * 2.4);
            float moss = smoothstep(0.54, 0.82, vnoise(vWorldPos.xz * 0.85)) * 0.35;
            alb = vec3(0.46, 0.44, 0.39) * (0.84 + 0.28 * n);
            alb = mix(alb, vec3(0.24, 0.36, 0.19), moss);
            rough = 0.86; nStr = 0.75;
          } else if(vEmissive > 0.02){
            float flow = 0.5 + 0.5 * sin(vWorldPos.x * 0.55 + vWorldPos.z * 0.55 - uTime * 3.4);
            alb = mix(vec3(0.44, 0.40, 0.30), vec3(1.12, 0.84, 0.36), 0.35 + 0.65 * flow);
            conduitGlow = vEmissive * (0.55 + 0.45 * flow);
            rough = 0.32; nStr = 0.25;
          } else {
            alb = vec3(0.30, 0.29, 0.27);
            rough = 0.84; nStr = 0.4;
          }
        }
        if(uMatType == 12){
          vec3 fN = normalize(vNorm);
          float fFres = pow(1.0 - max(dot(fN, V), 0.0), 2.4);
          if(vPartId > -1.5){
            // Flat River Stone & host rock matrix (smooth slate-grey)
            float grain = 0.88 + 0.22 * vnoise(vWorldPos.xz * 9.0);
            alb = vec3(0.35, 0.38, 0.42) * grain;
            rough = 0.42; nStr = 0.25;
          } else if(vPartId > -2.5){
            // White Aster stems & leaves
            alb = vec3(0.22, 0.49, 0.20);
            rough = 0.72; nStr = 0.15;
          } else if(vPartId > -3.5){
            // White Aster bright white petals
            alb = vec3(0.98, 0.98, 0.94);
            rough = 0.56; nStr = 0.05;
          } else if(vPartId > -4.5){
            // White Aster warm yellow center
            alb = vec3(0.96, 0.76, 0.16);
            rough = 0.50; nStr = 0.05;
          } else if(vPartId > -5.5){
            // Malachite Shard (faceted emerald/teal crystal with mineral banding + specular sheen)
            float band = 0.5 + 0.5 * sin(vLocalY * 28.0 + vWorldPos.x * 12.0);
            alb = mix(vec3(0.04, 0.45, 0.32), vec3(0.16, 0.76, 0.50), band);
            alb += vec3(0.12, 0.32, 0.24) * fFres;
            rough = 0.20; nStr = 0.0;
          } else if(vPartId > -6.5){
            // Tidal Sea Glass (frosted aqua/seafoam beveled wedge with bright rim tint)
            alb = vec3(0.32, 0.86, 0.82) + vec3(0.26, 0.56, 0.54) * fFres;
            rough = 0.28; nStr = 0.0;
            forageEmit = vec3(0.08, 0.28, 0.27) * (0.4 + 0.6 * fFres);
          } else if(vPartId > -7.5){
            // Alpine Thyme deep-green bushy foliage
            float leafN = 0.84 + 0.32 * vnoise(vWorldPos.xz * 14.0);
            alb = vec3(0.13, 0.30, 0.16) * leafN;
            rough = 0.84; nStr = 0.2;
          } else {
            // Alpine Thyme pale lavender-violet blossom tips
            alb = vec3(0.78, 0.60, 0.98);
            rough = 0.60; nStr = 0.05;
          }
        }
        if(uMatType == 13){
          vec3 wN = normalize(vNorm);
          float wFres = pow(1.0 - max(dot(wN, V), 0.0), 2.5);
          if(vPartId > -2.5){
            float course = 0.86 + 0.14 * vnoise(vWorldPos.xz * 3.2 + vWorldPos.y * 2.5);
            alb = vec3(0.70, 0.72, 0.75) * course;
            rough = 0.88; nStr = 0.8;
          } else if(vPartId > -3.5){
            alb = vec3(0.18, 0.21, 0.24);
            rough = 0.52; nStr = 0.25;
          } else if(vPartId > -4.5){
            alb = vec3(0.82, 0.65, 0.28);
            rough = 0.28; nStr = 0.1;
          } else if(vPartId > -5.5){
            // Crystalline rime-ice encasement
            alb = mix(vec3(0.66, 0.88, 1.0), vec3(0.95, 0.99, 1.0), wFres * 0.75);
            rough = 0.16; nStr = 0.08;
            forageEmit = vec3(0.28, 0.68, 0.95) * (0.45 + 0.55 * wFres);
          } else {
            // Spinning wind-vane arrow & anemometer cups
            vec3 frozenCol = vec3(0.55, 0.74, 0.88);
            vec3 thawedCol = vec3(0.92, 0.74, 0.34);
            alb = mix(frozenCol, thawedCol, step(0.5, vEmissive));
            rough = mix(0.38, 0.22, step(0.5, vEmissive)); nStr = 0.08;
            if(vEmissive < 0.5) forageEmit = vec3(0.16, 0.42, 0.62) * (0.35 + 0.45 * wFres);
          }
        }
        if(uMatType == 14){
          vec3 mN = normalize(vNorm);
          float mFres = pow(1.0 - max(dot(mN, V), 0.0), 2.5);
          if(vPartId > -2.5){
            alb = vec3(0.78, 0.75, 0.67) * (0.88 + 0.2 * vnoise(vWorldPos.xz * 2.8));
            rough = 0.86; nStr = 0.75;
          } else if(vPartId > -3.5){
            alb = vec3(0.76, 0.58, 0.24);
            rough = 0.32; nStr = 0.15;
          } else {
            alb = mix(vec3(0.96, 0.84, 0.46), vec3(1.0, 0.96, 0.78), mFres * 0.6);
            rough = 0.08; nStr = 0.0;
            forageEmit = mix(vec3(0.24, 0.16, 0.04), vec3(1.25, 0.95, 0.36), step(0.95, vEmissive)) * (0.45 + 0.55 * mFres);
          }
        }
        if(uMatType == 15){
          vec3 gN = normalize(vNorm);
          float gFres = pow(1.0 - max(dot(gN, V), 0.0), 2.4);
          if(vPartId < -2.5){
            // Floating White Aster Wind-Petal
            alb = vec3(1.0, 0.98, 0.92);
            rough = 0.42; nStr = 0.0;
            forageEmit = vec3(0.55, 0.52, 0.38);
          } else if(vTint < 0.5){
            // Sera's Blue Glass Marble
            alb = mix(vec3(0.08, 0.46, 0.98), vec3(0.52, 0.88, 1.0), gFres * 0.68);
            rough = 0.07; nStr = 0.0;
            forageEmit = vec3(0.08, 0.34, 0.72) * (0.45 + 0.65 * gFres);
          } else {
            // Sera's Green Glass Marble
            alb = mix(vec3(0.08, 0.74, 0.46), vec3(0.58, 1.0, 0.78), gFres * 0.68);
            rough = 0.07; nStr = 0.0;
            forageEmit = vec3(0.08, 0.62, 0.36) * (0.45 + 0.65 * gFres);
          }
        }
        if(uMatType == 16){
          if(vPartId > -1.5){
            // Shoreline reeds (olive-gold blades)
            float band = clamp(vLocalY * 0.75, 0.0, 1.0);
            alb = mix(vec3(0.18, 0.34, 0.14), mix(vec3(0.46, 0.56, 0.24), vec3(0.72, 0.62, 0.28), vTint), band);
            rough = 0.74; nStr = 0.08;
          } else if(vPartId > -2.5){
            // Velvety dark umber cattail head
            alb = vec3(0.24, 0.14, 0.08);
            rough = 0.92; nStr = 0.12;
          } else if(vPartId > -3.5){
            // Weathered timber mountain pennant pole
            alb = vec3(0.32, 0.27, 0.22);
            rough = 0.84; nStr = 0.2;
          } else {
            // Sun-bleached alpine saffron/crimson/cobalt wind cloth
            vec3 c1 = mix(vec3(0.84, 0.34, 0.18), vec3(0.88, 0.68, 0.20), smoothstep(0.2, 0.6, vSeed));
            vec3 cloth = mix(c1, vec3(0.24, 0.44, 0.66), smoothstep(0.65, 0.95, vSeed));
            alb = cloth * (0.9 + 0.14 * sin(vLocalY * 14.0));
            rough = 0.88; nStr = 0.05;
          }
        }
        if(uMatType == 17){
          // Pastoral weathered dry-stone wall blockwork with mossy mortar crevices
          float course = 0.76 + 0.24 * smoothstep(0.0, 0.20, abs(fract(vWorldPos.y * 3.8 + vnoise(vWorldPos.xz * 0.9) * 0.25) - 0.5));
          float stN = vnoise(vWorldPos.xz * 3.4 + vWorldPos.y * 4.6);
          float moss = smoothstep(0.46, 0.82, vnoise(vWorldPos.xz * 1.15)) * 0.42 * (1.0 - uTrueSight);
          alb = tex.rgb * vec3(0.56, 0.52, 0.45) * course * (0.80 + 0.32 * stN);
          alb = mix(alb, vec3(0.19, 0.30, 0.14), moss);
          rough = 0.90; nStr = 0.84;
        }
        if(uMatType == 18){
          // Shy Ground Wildlife (Hares & Deer): muted earthy fur & pale tail/antlers
          if(vTint < 0.5){
            vec3 fur = mix(vec3(0.32, 0.26, 0.19), vec3(0.41, 0.33, 0.24), vSeed);
            alb = (vPartId > -2.5 && vPartId < -1.5) ? vec3(0.76, 0.74, 0.68) : fur;
          } else {
            vec3 coat = mix(vec3(0.42, 0.30, 0.20), vec3(0.34, 0.27, 0.20), vSeed);
            if(vPartId > -2.5 && vPartId < -1.5) coat = vec3(0.78, 0.75, 0.68);
            else if(vPartId < -5.5) coat = vec3(0.56, 0.52, 0.44);
            alb = coat;
          }
          rough = 0.86; nStr = 0.0;
        }
        if(uMatType == 19){
          // Meadow Butterflies & Riparian Dragonflies
          if(vPartId > -3.5){
            if(vPartId > -1.5){
              alb = vec3(0.16, 0.14, 0.12);
            } else {
              vec3 wCream = vec3(0.92, 0.88, 0.76);
              vec3 wSulfur = vec3(0.88, 0.78, 0.44);
              vec3 wBlue = vec3(0.60, 0.75, 0.85);
              alb = vTint < 0.34 ? wCream : (vTint < 0.67 ? wSulfur : wBlue);
            }
          } else {
            alb = vPartId > -4.5 ? vec3(0.18, 0.42, 0.46) : vec3(0.74, 0.84, 0.86);
          }
          rough = 0.52; nStr = 0.0;
        }

        vec3 N = normalize(gl_FrontFacing ? vNorm : -vNorm);
        if(uHasNR == 1 && dist < 56.0 && nStr > 0.01){
          vec4 nr = texture(uNRTex, vUV);
          rough = nr.a;
          N = perturbNormal(N, vWorldPos, vUV, nr.rgb * 2.0 - 1.0, nStr * (1.0 - smoothstep(28.0, 56.0, dist)));
        }
        if(uMatType == 8) rough = max(rough, 0.86);
        if(uAlphaTest == 1 && vTint < 0.25){
          vec3 snowBough = vec3(0.92, 0.96, 1.02);
          float snowMask = smoothstep(0.15, 0.55, N.y) * (0.25 - vTint) * 2.6;
          alb = mix(alb, snowBough, clamp(snowMask, 0.0, 1.0));
        }
        alb *= mix(1.0, 0.66, uWetness * 0.65);
        rough = mix(rough, 0.20, uWetness * 0.58);

        // Prop-to-terrain base blending & contact AO (hides hard polygon intersection at ground level)
        if(vLocalY < 0.45 && (((uMatType == 0 || uMatType == 8) && uAlphaTest == 0) || (uMatType == 1 && vPartId < -1.5) || uMatType == 7 || ((uMatType == 13 || uMatType == 14) && vPartId > -2.5) || uMatType == 17)){
          float baseBlend = 1.0 - smoothstep(0.0, 0.45, max(vLocalY, 0.0));
          vec3 baseCol = vWorldPos.y > 68.0 ? vec3(0.84, 0.87, 0.92) : mix(vec3(0.22, 0.28, 0.14), vec3(0.30, 0.25, 0.14), vnoise(vWorldPos.xz * 2.5));
          baseCol = mix(baseCol, vec3(0.14, 0.13, 0.11), uTrueSight);
          alb = mix(alb, baseCol, baseBlend * 0.58) * (1.0 - baseBlend * 0.28);
          rough = mix(rough, 0.88, baseBlend * 0.5);
        }

        // Graceful moss & lichen on boulders, waystones, stone walls, and cottage eaves
        if(N.y > 0.25 && vWorldPos.y < 32.0 && (((uMatType == 0 || uMatType == 7 || uMatType == 8) && uAlphaTest == 0 && vPartId > -0.5) || (uMatType == 1 && vPartId > -1.5 && vPartId < -0.5) || uMatType == 17)){
          float mossDir = smoothstep(0.2, 0.75, dot(N, normalize(vec3(0.0, 0.72, -0.69))));
          float mossMask = mossDir * smoothstep(0.38, 0.72, vnoise(vWorldPos.xz * 0.06)) * (0.55 + 0.45 * vnoise(vWorldPos.xz * 2.2)) * (1.0 - smoothstep(24.0, 32.0, vWorldPos.y)) * (1.0 - uTrueSight);
          alb = mix(alb, vec3(0.24, 0.42, 0.18), mossMask * 0.52);
          rough = mix(rough, 0.78, mossMask * 0.4);
        }

        if(vWorldPos.y > 68.0 && N.y > 0.55 && (((uMatType == 0 || uMatType == 7 || uMatType == 8) && uAlphaTest == 0 && vPartId > -0.5) || (uMatType == 1 && vPartId > -1.5 && vPartId < -0.5))){
          float snowCap = smoothstep(68.0, 78.0, vWorldPos.y) * smoothstep(0.55, 0.78, N.y) * (1.0 - uTrueSight * 0.7);
          alb = mix(alb, vec3(0.90, 0.94, 0.98), snowCap);
          rough = mix(rough, 0.58, snowCap);
        }
        if(uTrueSight > 0.001 && uMatType != 2 && uMatType != 3 && uMatType != 5 && uMatType != 12 && uMatType != 15){
          vec3 grayDust = vec3(dot(alb, vec3(0.30, 0.55, 0.15))) * vec3(0.68, 0.62, 0.55);
          alb = mix(alb, grayDust, uTrueSight * 0.62);
        }

        float sh = (dist < 76.0 ? sampleShadow(vWorldPos, N) : 1.0) * evalCloudShadow(vWorldPos, uTime);
        vec3 direct = evalPBR(N, V, uSunDir, alb, rough, uSunCol * sh);

        // Foliage wrap lighting + warm backlit subsurface scattering
        if(uAlphaTest == 1){
          float impScale = uFadeDist > 500.0 ? 0.45 : 1.0;
          float wrap = max((dot(N, uSunDir) + 0.35) / 1.35, 0.0);
          float sss = pow(max(dot(-V, uSunDir), 0.0), 3.0) * 0.42 + 0.10;
          float sssBoost = vEmissive > 0.5 ? 1.08 : 1.02;
          vec3 transCol = alb * vec3(1.14, 1.08, 0.72) * sssBoost * impScale;
          direct += transCol * uSunCol * (sss * sh + wrap * 0.16 * sh) * vAO;
          direct += alb * uSkyHorizon * 0.06 * vAO;
        }

        vec3 amb = evalAmbientIBL(N, V, alb, rough, vAO);
        vec3 pts = evalPointLights(vWorldPos, N, V, alb, rough);
        vec3 extraEmit = forageEmit;
        if(uPulseWave.w > 0.001 && ((uAlphaTest == 1 && uFadeDist > 1.0) || uMatType == 12)){
          float pDist = length(vWorldPos.xz - uPulseWave.xy);
          float ring = exp(-pow((pDist - uPulseWave.z) / 11.0, 2.0)) * uPulseWave.w;
          vec3 pCol = length(uPulseColor) > 0.01 ? uPulseColor : vec3(1.65, 1.22, 0.44);
          extraEmit += pCol * ring * (uMatType == 12 ? 1.45 : 0.85);
        }
        if(conduitGlow > 0.001){
          extraEmit += (uMatType == 10 ? vec3(2.2, 0.68, 0.12) : vec3(1.35, 0.98, 0.34)) * conduitGlow;
        }
        vec3 col = applyAtmosphereFog(direct + amb + pts + extraEmit, vWorldPos, 1.0);
        col = applyLockedMistVeil(col, lockedMask);
        fragColor = vec4(col, 1.0);
        fragOcc = vec4(extraEmit * 0.22 * (1.0 - lockedMask * 0.88), 1.0);
      }
    `,
      GLSL_INST,
      GLSL_NOISE + GLSL_ATMO_PBR + GLSL_SHADOW,
    );

    // 4. Shadow Depth Pass (Synced Wind & Alpha-Tested Foliage)
    progs.shadow = createProgram(
      gl,
      `
      layout(location=0) in vec3 aPos; layout(location=2) in vec2 aUV; layout(location=4) in float aSway;
      layout(location=5) in vec4 aInstPosScale; layout(location=6) in vec4 aInstMeta;
      uniform mat4 uLightVP; uniform float uTime, uWind, uLeanAmt, uTrueSight, uPropFlora; uniform int uIsInst;
      out vec2 vUV;
      void main(){
        vec3 wp = aPos;
        if(uIsInst == 1){
          vec3 lp = aPos;
          if(uLeanAmt > 0.01) lp.y *= 0.82 + fract(aInstMeta.z * 37.3) * 0.36;
          float floraScale = 1.0;
          if(uPropFlora > 0.5 && uTrueSight > 0.001){
            floraScale = 1.0 - smoothstep(0.05, 0.90, uTrueSight);
            lp *= floraScale;
          }
          mat3 R = instBasis(aInstMeta.x, uLeanAmt, aInstMeta.z);
          wp = aInstPosScale.xyz + (R * lp) * aInstPosScale.w;
          wp = applyWindSway(wp, aInstPosScale.xyz, max(aSway, 0.0) * floraScale, uTime, uWind);
        }
        vUV = aUV;
        gl_Position = uLightVP * vec4(wp, 1.0);
      }
    `,
      `
      uniform sampler2D uAlbTex; uniform int uAlphaTest; in vec2 vUV;
      void main(){ if(uAlphaTest == 1 && texture(uAlbTex, vUV).a < 0.32) discard; }
    `,
      GLSL_INST,
    );

    // 5. Water Shader (RGB Beer-Lambert, Fresnel, Dual Normals, Rain Ripples, SSR, Mirror Bay & Turquoise Springs)
    progs.water = createProgram(
      gl,
      `
      layout(location=0) in vec3 aPos; layout(location=1) in float aDepth;
      uniform mat4 uViewProj; uniform float uTime; uniform vec3 uGladeZone, uBayZone;
      out vec3 vWorldPos; out float vDepth;
      void main(){
        vec3 p = aPos;
        float gladeW = 1.0 - smoothstep(uGladeZone.z * 0.55, uGladeZone.z, length(p.xz - uGladeZone.xy));
        float bayW = (1.0 - smoothstep(uBayZone.z * 0.55, uBayZone.z, length(p.xz - uBayZone.xy))) * (1.0 - smoothstep(0.4, 2.2, aDepth));
        float calm = 1.0 - max(bayW * 0.92, gladeW * 0.85);
        float swell = clamp(aDepth * 0.25, 0.0, 1.0) * calm;
        p.y += (sin(p.x*0.32 + uTime*1.35)*0.08 + cos(p.z*0.28 - uTime*1.15)*0.07) * swell;
        vWorldPos = p; vDepth = aDepth; gl_Position = uViewProj * vec4(p, 1.0);
      }
    `,
      `
      uniform sampler2D uWaterN, uReflCol, uReflDepth; uniform mat4 uViewProj; uniform float uTime, uRain;
      uniform vec3 uGladeZone, uBayZone;
      in vec3 vWorldPos; in float vDepth;
      layout(location=0) out vec4 fragColor; layout(location=1) out vec4 fragOcc;
      float linZ(float d){ return (0.2 * 1200.0) / (1200.0 - d * (1200.0 - 0.2)); }
      vec3 traceSSR(vec3 wp, vec3 R, vec3 skyRefl){
        if(R.y < -0.15) return skyRefl;
        float stepLen = 0.85; vec3 p = wp + R * 0.45;
        for(int i = 0; i < 16; i++){
          p += R * stepLen; stepLen *= 1.24;
          vec4 clip = uViewProj * vec4(p, 1.0);
          if(clip.w <= 0.1) break;
          vec3 ndc = clip.xyz / clip.w; vec2 suv = ndc.xy * 0.5 + 0.5;
          if(suv.x < 0.01 || suv.x > 0.99 || suv.y < 0.01 || suv.y > 0.99) break;
          float sceneD = texture(uReflDepth, suv).r;
          if(sceneD < 0.9999){
            float diff = linZ(ndc.z * 0.5 + 0.5) - linZ(sceneD);
            if(diff > 0.0 && diff < max(1.8, stepLen * 1.45)){
              vec2 edge = smoothstep(0.01, 0.12, suv) * (1.0 - smoothstep(0.88, 0.99, suv));
              float fade = edge.x * edge.y * (1.0 - float(i) / 16.0);
              return mix(skyRefl, texture(uReflCol, suv).rgb, clamp(fade * 0.94, 0.0, 0.94));
            }
          }
        }
        return skyRefl;
      }
      void main(){
        float gladeW = 1.0 - smoothstep(uGladeZone.z * 0.55, uGladeZone.z, length(vWorldPos.xz - uGladeZone.xy));
        float bayW = (1.0 - smoothstep(uBayZone.z * 0.55, uBayZone.z, length(vWorldPos.xz - uBayZone.xy))) * (1.0 - smoothstep(0.4, 2.2, vDepth));
        float wDist = length(uCamPos - vWorldPos);
        float nFade = 1.0 - smoothstep(25.0, 140.0, wDist);
        float nScale = mix(0.22, 0.025, clamp(bayW * 0.95 + gladeW * 0.75, 0.0, 1.0));
        vec2 uv1 = vWorldPos.xz * 0.09 + vec2(uTime * 0.032, uTime * 0.018);
        vec2 uv2 = vWorldPos.xz * 0.14 - vec2(uTime * 0.022, -uTime * 0.029);
        vec3 n1 = texture(uWaterN, uv1).rgb * 2.0 - 1.0;
        vec3 n2 = texture(uWaterN, uv2).rgb * 2.0 - 1.0;
        vec3 N = normalize(vec3((n1.x+n2.x)*nScale*nFade, 1.0, (n1.y+n2.y)*nScale*nFade));
        if(uRain > 0.04 && nFade > 0.02){
          vec2 rCell = floor(vWorldPos.xz * 1.4), rF = fract(vWorldPos.xz * 1.4) - 0.5;
          float ph = fract(uTime * 1.7 + hash12(rCell));
          float ring = sin((length(rF) - ph * 0.48) * 44.0) * exp(-abs(length(rF) - ph * 0.48) * 14.0) * (1.0 - ph);
          N = normalize(N + vec3(rF.x, 0.0, rF.y) * ring * uRain * 1.4 * nFade);
        }
        vec3 V = normalize(uCamPos - vWorldPos);
        float F = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 R = reflect(-V, N);
        vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, pow(max(R.y, 0.0), 0.56));
        if(bayW > 0.05 && R.y > 0.02){
          vec2 cUv = R.xz / (R.y + 0.18) * 1.35 + vec2(uTime * 0.008, uTime * 0.004);
          float c = smoothstep(0.50 - uCloudCover * 0.18, 0.82, fbm2D(cUv));
          skyRefl = mix(skyRefl, uSunCol * 0.92 + vec3(0.40), c * 0.72 * bayW);
        }
        vec3 envRefl = skyRefl;
        if(wDist < 240.0){
          vec3 ssr = traceSSR(vWorldPos, R, skyRefl);
          envRefl = mix(ssr, skyRefl, smoothstep(170.0, 240.0, wDist));
        }

        // RGB Beer-Lambert depth absorption + Shallow-Water Refraction + Mineral Turquoise Springs
        float d = max(vDepth, 0.0);
        vec3 absorb = exp(-d * vec3(0.48, 0.18, 0.11));
        vec3 shallow = mix(vec3(0.14, 0.48, 0.52), vec3(0.16, 0.86, 0.80), gladeW);
        vec3 deep = mix(vec3(0.02, 0.11, 0.22), vec3(0.04, 0.44, 0.52), gladeW);
        if(uTrueSight > 0.001){
          shallow = mix(shallow, vec3(0.24, 0.25, 0.12), uTrueSight);
          deep = mix(deep, vec3(0.03, 0.04, 0.05), uTrueSight);
        }
        vec3 waterCol = mix(deep, shallow, absorb);

        vec2 scrSize = vec2(textureSize(uReflCol, 0));
        vec2 scrUv = gl_FragCoord.xy / scrSize;
        vec2 refrUv = clamp(scrUv + N.xz * clamp(d * 0.55, 0.0, 1.0) * 0.028, 0.002, 0.998);
        if(texture(uReflDepth, refrUv).r <= gl_FragCoord.z) refrUv = scrUv;
        vec3 refrTint = mix(mix(vec3(0.55, 0.85, 0.88), vec3(0.52, 0.98, 0.92), gladeW), vec3(0.46, 0.48, 0.26), uTrueSight);
        vec3 refrCol = texture(uReflCol, refrUv).rgb * mix(refrTint, vec3(1.0), absorb);
        vec3 bodyCol = mix(waterCol, refrCol, clamp(absorb.g * mix(0.88, 0.74, gladeW), 0.0, 0.92));

        vec3 H = normalize(V + uSunDir);
        vec3 spec = uSunCol * pow(max(dot(N, H), 0.0), 240.0) * 2.8 * evalCloudShadow(vWorldPos, uTime);

        // Organic FBM shoreline surf foam (gentler in mirror flats and warm springs)
        float foam = 0.0;
        if(d < 0.72 && wDist < 220.0){
          float foamN = fbm2D(vWorldPos.xz * 0.85 - vec2(uTime * 0.22, uTime * 0.16));
          float waveLine = 0.5 + 0.5 * sin(vDepth * 9.0 - uTime * 3.0 + foamN * 4.5);
          foam = (1.0 - smoothstep(0.0, 0.62, d)) * smoothstep(0.32, 0.72, foamN * 0.7 + waveLine * 0.45);
          foam *= mix(1.0, 0.28, max(bayW, gladeW * 0.7));
        }

        float reflMix = mix(clamp(F * 0.90 + 0.08, 0.0, 1.0), clamp(0.58 + F * 0.40, 0.0, 0.96), bayW);
        vec3 oilSlick = vec3(0.38, 0.26, 0.48) * pow(1.0 - max(dot(N, V), 0.0), 3.0) * (0.5 + 0.5 * sin(vWorldPos.x * 0.4 + vWorldPos.z * 0.35 + uTime * 0.6)) * uTrueSight * 0.35;
        vec3 col = mix(bodyCol, envRefl, reflMix) + spec + oilSlick;
        vec3 foamCol = mix(mix(vec3(0.88, 0.93, 0.97), vec3(0.84, 0.98, 0.96), gladeW), vec3(0.62, 0.54, 0.34), uTrueSight * 0.8);
        col = mix(col, foamCol, clamp(foam * 0.72, 0.0, 0.78));
        col = applyAtmosphereFog(col, vWorldPos, 0.95);
        float lockedMask = evalTerritoryLockedMask(vWorldPos.xz);
        col = applyLockedMistVeil(col, lockedMask);
        fragColor = vec4(col, smoothstep(0.0, 0.12, d));
        fragOcc = vec4(0.0, 0.0, 0.0, 1.0);
      }
    `,
      "",
      GLSL_NOISE + GLSL_ATMO_PBR,
    );

    // 6. Soaring Flapping Biome Birds (gradual unlock & thermal drift)
    progs.birds = createProgram(
      gl,
      `
      uniform mat4 uViewProj; uniform vec3 uCamPos; uniform float uTime, uSunY, uActiveBirds;
      out float vAlpha, vShade, vDist;
      void main(){
        int bId = gl_VertexID / 30, v = gl_VertexID % 30;
        float fId = float(bId);
        float unlockFade = smoothstep(fId, fId + 1.4, uActiveBirds);
        vec2 thermAnchor = vec2(
          hash12(vec2(fId, 1.7)) * 150.0 + uTime * (0.45 + hash12(vec2(fId, 2.3)) * 0.55),
          hash12(vec2(fId, 3.1)) * 150.0 - uTime * (0.35 + hash12(vec2(fId, 4.7)) * 0.45)
        );
        vec2 thermXZ = uCamPos.xz + mod(thermAnchor - uCamPos.xz, 150.0) - 75.0;
        float ang = uTime * (0.22 + mod(fId, 4.0) * 0.04) + fId * 1.15;
        float rad = 11.0 + hash12(vec2(fId, 5.9)) * 17.0;
        float alt = max(uCamPos.y, 10.0) + 11.0 + hash12(vec2(fId, 7.3)) * 22.0 + sin(uTime * 0.65 + fId) * 2.2;
        vec3 center = vec3(thermXZ.x + cos(ang) * rad, alt, thermXZ.y + sin(ang) * rad);
        vec3 fwd = normalize(vec3(-sin(ang), 0.0, cos(ang)));
        vec3 right = normalize(vec3(fwd.z, 0.0, -fwd.x) + vec3(0.0, 0.16, 0.0));
        vec3 up = normalize(cross(fwd, right));
        float glide = smoothstep(-0.2, 0.55, sin(uTime * 0.75 + fId * 1.9));
        float flap = sin(uTime * 6.8 + fId * 2.1) * 0.24 * glide;
        float yWrist = 0.09 + flap * 0.45;
        float yTip = 0.17 + flap;
        vec3 off = vec3(0.0);
        if(v < 6){
          vec3 head = fwd * 0.42;
          vec3 tail = -fwd * 0.40;
          vec3 bodyR = fwd * 0.08 + right * 0.065;
          vec3 bodyL = fwd * 0.08 - right * 0.065;
          if(v==0 || v==3) off = head;
          else if(v==1) off = bodyR;
          else if(v==2 || v==4) off = tail;
          else off = bodyL;
        } else {
          float side = (v < 18) ? 1.0 : -1.0;
          int lv = (v < 18) ? (v - 6) : (v - 18);
          vec3 sLE = fwd * 0.16 + right * (0.05 * side);
          vec3 sTE = -fwd * 0.07 + right * (0.05 * side);
          vec3 wLE = fwd * 0.15 + right * (0.48 * side) + up * yWrist;
          vec3 wTE = -fwd * 0.04 + right * (0.48 * side) + up * yWrist;
          vec3 tLE = -fwd * 0.10 + right * (0.90 * side) + up * yTip;
          vec3 tTE = -fwd * 0.15 + right * (0.90 * side) + up * yTip;
          if(lv==0) off = sLE;
          else if(lv==1 || lv==4) off = wLE;
          else if(lv==2 || lv==3) off = sTE;
          else if(lv==5 || lv==8 || lv==9) off = wTE;
          else if(lv==6) off = wLE;
          else if(lv==7 || lv==10) off = tLE;
          else off = tTE;
        }
        vec3 p = center + off;
        gl_Position = uViewProj * vec4(p, 1.0);
        float ndcY = gl_Position.y / max(gl_Position.w, 0.001);
        float frustumFade = 1.0 - smoothstep(0.55, 0.95, ndcY);
        float lightFade = smoothstep(0.05, 0.26, uSunY);
        float thermFade = 1.0 - smoothstep(48.0, 74.0, length(thermXZ - uCamPos.xz));
        vDist = length(center - uCamPos);
        float distFade = (1.0 - smoothstep(58.0, 96.0, vDist)) * thermFade;
        vAlpha = unlockFade * lightFade * frustumFade * distFade;
        vShade = 0.72 + 0.35 * uSunY;
      }
    `,
      `
      uniform vec3 uRegionTint, uFogCol; uniform float uFogDensity;
      in float vAlpha, vShade, vDist;
      layout(location=0) out vec4 fragColor; layout(location=1) out vec4 fragOcc;
      void main(){
        if(vAlpha <= 0.004) discard;
        vec3 col = uRegionTint * vShade;
        float fogAmt = clamp(1.0 - exp(-vDist * uFogDensity * 0.85), 0.0, 0.75);
        col = mix(col, uFogCol, fogAmt);
        fragColor = vec4(col, vAlpha);
        fragOcc = vec4(0.0);
      }
    `,
      GLSL_NOISE,
    );

    // 7. Weather (Rain Streaks + Snowflakes)
    progs.weather = createProgram(
      gl,
      `
      uniform mat4 uViewProj; uniform vec3 uCamPos; uniform float uTime, uWind; uniform int uMode;
      out float vAlpha;
      void main(){
        int id = (uMode == 0) ? (gl_VertexID / 2) : gl_VertexID;
        float fid = float(id);
        vec3 rnd = vec3(hash12(vec2(fid, 1.3)), hash12(vec2(fid, 2.7)), hash12(vec2(fid, 4.1)));
        float box = 36.0;
        float speed = (uMode == 0) ? 24.0 : 2.8;
        vec3 off = vec3(
          mod(rnd.x * box + uTime * uWind * (uMode==0?2.8:1.2) - uCamPos.x, box) - box*0.5,
          mod(rnd.y * 22.0 - uTime * speed - uCamPos.y, 22.0) - 6.0,
          mod(rnd.z * box - uCamPos.z, box) - box*0.5
        );
        vec3 wp = uCamPos + off;
        if(uMode == 0 && (gl_VertexID % 2 == 1)) wp += vec3(-uWind * 0.14, 0.85, 0.0);
        vAlpha = 1.0 - smoothstep(10.0, 18.0, length(off.xz));
        gl_Position = uViewProj * vec4(wp, 1.0);
        gl_PointSize = (uMode == 1) ? clamp(42.0 / max(gl_Position.w, 1.0), 1.5, 5.5) : 1.0;
      }
    `,
      `
      uniform float uIntensity; uniform int uMode; in float vAlpha;
      layout(location=0) out vec4 fragColor; layout(location=1) out vec4 fragOcc;
      void main(){
        float a = vAlpha * uIntensity * (uMode == 0 ? 0.34 : 0.78);
        if(uMode == 1 && length(gl_PointCoord - 0.5) > 0.5) discard;
        vec3 c = (uMode == 0) ? vec3(0.75, 0.82, 0.90) : vec3(0.95, 0.97, 1.0);
        fragColor = vec4(c, a); fragOcc = vec4(0.0);
      }
    `,
      GLSL_NOISE,
    );

    // 7b. Valley & Coastal Cove Mist Ribbons (Golden Hour & Morning)
    progs.mist = createProgram(
      gl,
      `
      uniform mat4 uViewProj; uniform vec3 uCamPos; uniform float uTime;
      out vec2 vQuadUV; out vec3 vWorldPos; out float vSeed;
      void main(){
        int id = gl_VertexID / 6, v = gl_VertexID % 6;
        vec2 camCell = floor(uCamPos.xz / 44.0);
        int gx = (id % 5) - 2, gz = (id / 5) - 2;
        vec2 cell = camCell + vec2(float(gx), float(gz));
        float seed = hash12(cell);
        vec2 centerXZ = (cell + vec2(0.2 + 0.6 * hash12(cell + 7.1), 0.2 + 0.6 * hash12(cell + 13.3))) * 44.0;
        centerXZ += vec2(sin(uTime * 0.09 + seed * 6.28), cos(uTime * 0.07 + seed * 6.28)) * 4.5;
        float y = 1.4 + hash12(cell + 23.7) * 2.6;
        vec2 q = vec2((v==1 || v==4 || v==5) ? 1.0 : -1.0, (v==2 || v==3 || v==5) ? 1.0 : -1.0);
        float halfSz = 22.0 + hash12(cell + 31.9) * 10.0;
        vec3 wp = vec3(centerXZ.x + q.x * halfSz, y, centerXZ.y + q.y * halfSz);
        vQuadUV = q; vWorldPos = wp; vSeed = seed;
        gl_Position = uViewProj * vec4(wp, 1.0);
      }
    `,
      `
      uniform float uTime, uMistStrength;
      in vec2 vQuadUV; in vec3 vWorldPos; in float vSeed;
      layout(location=0) out vec4 fragColor; layout(location=1) out vec4 fragOcc;
      void main(){
        float radial = 1.0 - smoothstep(0.18, 1.0, length(vQuadUV));
        if(radial <= 0.002) discard;
        vec3 toFrag = vWorldPos - uCamPos;
        float dist = length(toFrag);
        float absVy = abs(toFrag.y) / max(dist, 0.001);
        float grazeFade = smoothstep(0.08, 0.28, absVy) * smoothstep(1.2, 3.6, abs(uCamPos.y - vWorldPos.y));
        if(grazeFade <= 0.002) discard;
        float wisp = vnoise(vWorldPos.xz * 0.055 + vec2(uTime * 0.025, -uTime * 0.015)) * 0.65
                   + vnoise(vWorldPos.xz * 0.14 - vec2(uTime * 0.035, uTime * 0.02)) * 0.35;
        float distFade = smoothstep(8.0, 22.0, dist) * (1.0 - smoothstep(70.0, 130.0, dist));
        float a = radial * smoothstep(0.28, 0.78, wisp) * distFade * grazeFade * uMistStrength * 0.24;
        if(a <= 0.003) discard;
        vec3 col = mix(uFogCol, uSunCol * 1.05, 0.22);
        fragColor = vec4(col, a);
        fragOcc = vec4(0.0);
      }
    `,
      GLSL_NOISE,
      GLSL_NOISE + GLSL_ATMO_PBR,
    );

    // 8. Chimney Smoke, Painterly Hearth Flames/Sparks/Smoke, Dusk Fireflies, Autumn Leaves, Alpine Spindrift, Sun Motes
    progs.particles = createProgram(
      gl,
      `
      uniform mat4 uViewProj; uniform vec3 uCamPos; uniform vec4 uSources[16]; uniform float uTime, uWind, uPointScale; uniform int uKind;
      out float vLife, vSeed, vIgnite;
      void main(){
        int id = gl_VertexID;
        float fid = float(id);
        vec3 wp;
        vSeed = hash12(vec2(fid, 3.7));
        vIgnite = 1.0;
        float worldSz = 0.5;
        float maxPx = 42.0;
        if(uKind == 0){
          vec4 src = uSources[id / 12];
          float life = fract(uTime * 0.18 + hash12(vec2(fid, 5.1)));
          wp = src.xyz + vec3(life*uWind*2.8 + sin(uTime+fid)*0.35, life * 8.5, cos(uTime*0.8+fid)*0.35);
          vLife = life;
          worldSz = mix(0.65, 2.6, life);
        } else if(uKind == 1){
          // Layered Painterly Flame Tongues (20 per hearth)
          vec4 src = uSources[id / 20];
          vIgnite = clamp(src.w, 0.0, 1.0);
          float h1 = hash12(vec2(fid, 8.3)), h2 = hash12(vec2(fid, 14.9)), h3 = hash12(vec2(fid, 21.7));
          float life = fract(uTime * (0.95 + h1 * 0.55) + h2);
          float ang = h3 * 6.28318 + sin(uTime * 1.4 + fid) * 0.22;
          float rad = (1.0 - life * 0.68) * (0.04 + h1 * 0.24);
          wp = src.xyz + vec3(cos(ang)*rad, 0.14 + life * 0.56 * (0.35 + 0.65 * vIgnite), sin(ang)*rad);
          vLife = life;
          worldSz = mix(0.92, 0.42, life) * (0.35 + 0.65 * vIgnite);
          maxPx = 148.0;
        } else if(uKind == 2){
          vec3 off = vec3(
            mod(hash12(vec2(fid,1.1))*56.0 - uCamPos.x, 56.0) - 28.0,
            1.2 + hash12(vec2(fid,2.2))*5.5 + sin(uTime*1.6 + fid)*0.6,
            mod(hash12(vec2(fid,3.3))*56.0 - uCamPos.z, 56.0) - 28.0
          );
          wp = vec3(uCamPos.x + off.x, max(uCamPos.y - 4.0, 0.8) + off.y * 0.65, uCamPos.z + off.z);
          vLife = 0.5 + 0.5 * sin(uTime * 3.1 + fid * 1.9);
          worldSz = 0.35; maxPx = 9.0;
        } else if(uKind == 3){
          // Drifting Autumn Leaves
          float box = 28.0;
          vec3 off = vec3(
            mod(hash12(vec2(fid, 1.7))*box + uTime*(0.7 + uWind*1.6) + sin(uTime*1.4 + fid)*1.1 - uCamPos.x, box) - box*0.5,
            mod(hash12(vec2(fid, 2.9))*14.0 - uTime*1.15 - uCamPos.y, 14.0) - 3.5,
            mod(hash12(vec2(fid, 4.3))*box + cos(uTime*1.1 + fid)*0.9 - uCamPos.z, box) - box*0.5
          );
          wp = uCamPos + off;
          vLife = hash12(vec2(fid, 7.7));
          worldSz = 0.28; maxPx = 9.0;
        } else if(uKind == 4){
          // Alpine Spindrift
          float box = 26.0;
          float spd = 4.2 + abs(uWind) * 5.2;
          vec3 off = vec3(
            mod(hash12(vec2(fid, 3.1))*box + uTime*spd*sign(uWind + 0.01) - uCamPos.x, box) - box*0.5,
            hash12(vec2(fid, 5.7))*2.6 - 2.1 + sin(uTime*4.5 + fid)*0.22,
            mod(hash12(vec2(fid, 8.9))*box + uTime*1.2 - uCamPos.z, box) - box*0.5
          );
          wp = uCamPos + off;
          vLife = 1.0 - smoothstep(7.0, 13.0, length(off.xz));
          worldSz = 0.20; maxPx = 9.0;
        } else if(uKind == 6){
          // Hearth Translucent Grey-Blue Smoke Wisps (10 per hearth)
          vec4 src = uSources[id / 10];
          vIgnite = smoothstep(0.25, 1.0, src.w);
          float h1 = hash12(vec2(fid, 6.1)), h2 = hash12(vec2(fid, 12.7));
          float life = fract(uTime * 0.24 + h1);
          wp = src.xyz + vec3(
            life * uWind * 1.15 + sin(uTime * 1.2 + fid) * (0.14 + life * 0.26),
            0.68 + life * 2.9 * vIgnite,
            cos(uTime * 0.9 + fid) * (0.14 + life * 0.26)
          );
          vLife = life;
          worldSz = mix(0.42, 1.28, life) * vIgnite;
          maxPx = 64.0;
        } else if(uKind == 7){
          // Sharp Rising Hearth Ember Sparks (14 per hearth)
          vec4 src = uSources[id / 14];
          vIgnite = clamp(src.w, 0.0, 1.0);
          float h1 = hash12(vec2(fid, 4.3)), h2 = hash12(vec2(fid, 9.7)), h3 = hash12(vec2(fid, 17.3));
          float life = fract(uTime * (1.05 + h1 * 0.65) + h2);
          float a = h3 * 6.28318 + uTime * (1.8 + h1 * 1.2);
          float r = 0.08 + life * (0.28 + h3 * 0.26);
          wp = src.xyz + vec3(
            cos(a) * r + life * uWind * 0.45,
            0.20 + life * 2.55 * (0.4 + 0.6 * vIgnite),
            sin(a) * r
          );
          vLife = life;
          worldSz = mix(0.06, 0.12, h1) * vIgnite;
          maxPx = 11.0;
        } else {
          // Woodland Pollen / Sun Motes
          float box = 18.0;
          vec3 off = vec3(
            mod(hash12(vec2(fid, 2.1))*box + sin(uTime*0.35 + fid)*1.2 - uCamPos.x, box) - box*0.5,
            mod(hash12(vec2(fid, 4.7))*7.0 + uTime*0.18 - uCamPos.y, 7.0) - 2.5,
            mod(hash12(vec2(fid, 6.3))*box + cos(uTime*0.3 + fid)*1.2 - uCamPos.z, box) - box*0.5
          );
          wp = uCamPos + off;
          vLife = 0.5 + 0.5 * sin(uTime * 1.8 + fid * 2.3);
          worldSz = 0.16; maxPx = 9.0;
        }
        gl_Position = uViewProj * vec4(wp, 1.0);
        float pScale = max(uPointScale, 320.0);
        gl_PointSize = clamp(worldSz * pScale / max(gl_Position.w, 0.7), 1.5, maxPx);
      }
    `,
      `
      uniform int uKind; uniform float uStrength, uTime, uTrueSight; in float vLife, vSeed, vIgnite;
      layout(location=0) out vec4 fragColor; layout(location=1) out vec4 fragOcc;
      void main(){
        if(uKind == 1){
          if(vIgnite <= 0.01) discard;
          float py = 1.0 - gl_PointCoord.y;
          float px = gl_PointCoord.x * 2.0 - 1.0;
          float sway = sin(uTime * 7.0 + vSeed * 19.3 + py * 4.5) * 0.20 * py
                     + sin(uTime * 11.7 + vSeed * 31.1 + py * 6.8) * 0.08 * py * py;
          float fx = px - sway;
          float baseRound = smoothstep(0.0, 0.24, py);
          float taper = pow(max(1.0 - py, 0.0), 0.72);
          float halfW = (0.12 + 0.68 * sqrt(baseRound)) * taper;
          float radial = abs(fx) / max(halfW, 0.001);
          float edgeN = (vnoise(vec2(px * 3.0 + vSeed * 7.1, py * 4.5 - uTime * 4.5)) - 0.5) * 0.26;
          float mask = (1.0 - smoothstep(0.45, 1.0, radial + edgeN))
                     * smoothstep(0.0, 0.08, py) * smoothstep(1.0, 0.76, py);
          if(mask <= 0.008) discard;
          float coreMask = (1.0 - smoothstep(0.0, 0.55, radial))
                         * smoothstep(0.06, 0.22, py) * (1.0 - smoothstep(0.32, 0.64, py));
          vec3 crimsonTip = vec3(0.78, 0.11, 0.03);
          vec3 amberBody  = vec3(1.58, 0.66, 0.10);
          vec3 creamCore  = vec3(1.92, 1.78, 1.42);
          vec3 c = mix(amberBody, crimsonTip, smoothstep(0.35, 0.90, py));
          c = mix(c, creamCore, clamp(coreMask, 0.0, 1.0));
          float lifeFade = smoothstep(0.0, 0.12, vLife) * (1.0 - smoothstep(0.55, 1.0, vLife));
          float a = mask * lifeFade * vIgnite * 0.92;
          fragColor = vec4(c, a); fragOcc = vec4(c * a * 0.12, 1.0);
          return;
        }
        float d = length(gl_PointCoord - 0.5); if(d > 0.5) discard;
        float soft = exp(-d * d * (uKind == 7 ? 38.0 : (uKind >= 2 && uKind != 6 ? 22.0 : 10.0)));
        if(uKind == 0){
          float a = soft * (1.0 - vLife) * smoothstep(0.0, 0.15, vLife) * 0.24;
          fragColor = vec4(vec3(0.72, 0.75, 0.80), a); fragOcc = vec4(0.0);
        } else if(uKind == 6){
          float a = soft * (1.0 - vLife) * smoothstep(0.0, 0.18, vLife) * vIgnite * 0.17;
          if(a <= 0.003) discard;
          fragColor = vec4(vec3(0.56, 0.62, 0.70), a); fragOcc = vec4(0.0);
        } else if(uKind == 7){
          vec3 c = mix(vec3(3.4, 2.05, 0.68), vec3(2.4, 0.42, 0.08), vLife);
          float a = soft * (1.0 - vLife) * smoothstep(0.0, 0.10, vLife) * vIgnite * 0.95;
          if(a <= 0.005) discard;
          fragColor = vec4(c, a); fragOcc = vec4(c * a * 0.2, 1.0);
        } else if(uKind == 2){
          vec3 c = vec3(2.4, 2.8, 0.85);
          float a = soft * vLife * uStrength * 0.9;
          fragColor = vec4(c, a); fragOcc = vec4(c * a * 0.2, 1.0);
        } else if(uKind == 3){
          vec3 c = mix(vec3(0.88, 0.34, 0.08), vec3(0.96, 0.72, 0.16), fract(vLife * 7.3));
          float a = smoothstep(0.48, 0.18, d) * uStrength * 0.78;
          fragColor = vec4(c, a); fragOcc = vec4(0.0);
        } else if(uKind == 4){
          float a = soft * vLife * uStrength * 0.48;
          fragColor = vec4(vec3(0.92, 0.96, 1.0), a); fragOcc = vec4(0.0);
        } else {
          vec3 c = mix(vec3(1.35, 1.18, 0.78), vec3(0.85, 0.52, 0.22), uTrueSight);
          float a = soft * vLife * uStrength * 0.28;
          fragColor = vec4(c, a); fragOcc = vec4(0.0);
        }
      }
    `,
      GLSL_NOISE,
      GLSL_NOISE,
    );

    // 9. Waystone Sky Beacons & Lighthouse Volumetric Beams
    progs.beacon = createProgram(
      gl,
      `
      uniform mat4 uViewProj; uniform vec3 uCamPos; uniform vec4 uBeacons[8], uBeaconMeta[8];
      out vec2 vUv; out float vDist, vStyle;
      void main(){
        int bId = gl_VertexID / 6, c = gl_VertexID % 6;
        vec3 base = uBeacons[bId].xyz;
        vec4 meta = uBeaconMeta[bId];
        vec3 toC = uCamPos - base; vDist = length(toC.xz);
        vec3 right = normalize(vec3(-toC.z, 0.0, toC.x) + vec3(1e-4, 0.0, 0.0));
        vec2 q = c==0?vec2(-1,0):c==1?vec2(1,0):c==2?vec2(1,1):c==3?vec2(-1,0):c==4?vec2(1,1):vec2(-1,1);
        vec3 wp = base + right * (q.x * mix(0.28, 1.05, q.y) * meta.w) + vec3(0.0, meta.x + q.y * meta.y, 0.0);
        vUv = vec2(q.x * 0.5 + 0.5, q.y); vStyle = meta.z; gl_Position = uViewProj * vec4(wp, 1.0);
      }
    `,
      `
      uniform float uTime; in vec2 vUv; in float vDist, vStyle;
      layout(location=0) out vec4 fragColor; layout(location=1) out vec4 fragOcc;
      void main(){
        float beam = exp(-pow((vUv.x - 0.5) * 4.6, 2.0));
        float vert = smoothstep(0.0, 0.03, vUv.y) * (1.0 - smoothstep(0.14, 1.0, vUv.y));
        float pulse = 0.74 + 0.26 * sin(uTime * 2.4 - vUv.y * 8.0);
        float a = beam * vert * pulse * (0.34 + 0.45 * smoothstep(3.0, 12.0, vDist));
        vec3 col = vStyle < 0.5
          ? vec3(0.45, 1.95, 2.05)
          : vStyle < 1.5
            ? vec3(2.15, 1.55, 0.55)
            : vStyle < 2.5
              ? vec3(0.62, 1.55, 2.35)
              : vec3(0.48, 1.85, 1.38);
        fragColor = vec4(col, a); fragOcc = vec4(col * a * 0.2, 1.0);
      }
    `,
    );

    progs.lighthouseBeam = createProgram(
      gl,
      `
      uniform mat4 uViewProj; uniform vec3 uCamPos; uniform vec4 uLighthouses[4]; uniform float uTime;
      out vec2 vUv;
      void main(){
        int lId = gl_VertexID / 12, side = (gl_VertexID / 6) % 2, c = gl_VertexID % 6;
        vec4 lh = uLighthouses[lId];
        float ang = uTime * 0.58 + lh.w + float(side) * 3.14159265;
        vec3 dir = normalize(vec3(cos(ang), -0.095, sin(ang)));
        vec3 perp = normalize(cross(dir, normalize(uCamPos - (lh.xyz + dir * 24.0))) + vec3(0.0, 1e-4, 0.0));
        vec2 q = c==0?vec2(0,-1):c==1?vec2(1,-1):c==2?vec2(1,1):c==3?vec2(0,-1):c==4?vec2(1,1):vec2(0,1);
        vec3 wp = lh.xyz + dir * (q.x * 78.0) + perp * (q.y * mix(0.85, 11.5, q.x));
        vUv = vec2(q.x, q.y * 0.5 + 0.5); gl_Position = uViewProj * vec4(wp, 1.0);
      }
    `,
      `
      uniform float uStrength; in vec2 vUv;
      layout(location=0) out vec4 fragColor; layout(location=1) out vec4 fragOcc;
      void main(){
        float core = exp(-pow((vUv.y - 0.5) * 3.4, 2.0));
        float a = core * smoothstep(0.0, 0.06, vUv.x) * pow(1.0 - vUv.x, 1.55) * 0.34 * uStrength;
        vec3 col = vec3(2.8, 2.15, 1.15);
        fragColor = vec4(col, a); fragOcc = vec4(col * a * 0.15, 1.0);
      }
    `,
    );

    // 10. Post-Processing: God Rays, Blur, Composite (ACES + Underwater + Vignette + Grain)
    progs.godrays = createProgram(
      gl,
      fsQuadVS,
      `
      uniform sampler2D uOccTex; uniform vec2 uSunScreen; uniform float uRayStrength;
      in vec2 vUv; out vec4 fragColor;
      void main(){
        vec2 delta = (vUv - uSunScreen) * (1.0 / 28.0) * 0.92;
        vec2 uv = vUv - delta * hash12(gl_FragCoord.xy);
        vec3 sum = vec3(0.0); float decay = 1.0;
        for(int i=0; i<28; i++){
          uv -= delta;
          sum += texture(uOccTex, clamp(uv, 0.001, 0.999)).rgb * decay;
          decay *= 0.952;
        }
        fragColor = vec4(min(sum * (0.036 * uRayStrength), vec3(0.45)), 1.0);
      }
    `,
      "",
      GLSL_NOISE,
    );

    progs.blur = createProgram(
      gl,
      fsQuadVS,
      `
      uniform sampler2D uTex; uniform vec2 uDir; uniform int uThresh;
      in vec2 vUv; out vec4 fragColor;
      void main(){
        vec2 ts = uDir / vec2(textureSize(uTex, 0));
        const float w[5] = float[5](0.227, 0.194, 0.121, 0.054, 0.016);
        vec3 c = texture(uTex, vUv).rgb;
        if(uThresh == 1) c = max(c - vec3(1.05), vec3(0.0));
        vec3 sum = c * w[0];
        for(int i=1; i<5; i++){
          vec3 a = texture(uTex, vUv + ts*float(i)).rgb, b = texture(uTex, vUv - ts*float(i)).rgb;
          if(uThresh == 1){ a = max(a-1.05,0.0); b = max(b-1.05,0.0); }
          sum += (a + b) * w[i];
        }
        fragColor = vec4(sum, 1.0);
      }
    `,
    );

    progs.ssao = createProgram(
      gl,
      fsQuadVS,
      `
      uniform sampler2D uDepthTex;
      uniform mat4 uProj, uInvProj;
      in vec2 vUv; out vec4 fragColor;
      vec3 getViewPos(vec2 uv, float d){
        vec4 clip = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
        vec4 vp = uInvProj * clip;
        return vp.xyz / vp.w;
      }
      void main(){
        float d = texture(uDepthTex, vUv).r;
        if(d >= 0.9999){ fragColor = vec4(1.0); return; }
        vec3 pC = getViewPos(vUv, d);
        float distFade = 1.0 - smoothstep(45.0, 95.0, -pC.z);
        if(distFade <= 0.005){ fragColor = vec4(1.0); return; }

        vec2 ts = 1.0 / vec2(textureSize(uDepthTex, 0));
        vec3 pL = getViewPos(vUv - vec2(ts.x, 0.0), texture(uDepthTex, vUv - vec2(ts.x, 0.0)).r);
        vec3 pR = getViewPos(vUv + vec2(ts.x, 0.0), texture(uDepthTex, vUv + vec2(ts.x, 0.0)).r);
        vec3 pD = getViewPos(vUv - vec2(0.0, ts.y), texture(uDepthTex, vUv - vec2(0.0, ts.y)).r);
        vec3 pU = getViewPos(vUv + vec2(0.0, ts.y), texture(uDepthTex, vUv + vec2(0.0, ts.y)).r);
        vec3 dX = (abs(pR.z - pC.z) < abs(pC.z - pL.z)) ? (pR - pC) : (pC - pL);
        vec3 dY = (abs(pU.z - pC.z) < abs(pC.z - pD.z)) ? (pU - pC) : (pC - pD);
        vec3 N = normalize(cross(dX, dY));

        vec3 up = abs(N.z) < 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
        vec3 T = normalize(cross(up, N));
        vec3 B = cross(N, T);
        float ang = hash12(gl_FragCoord.xy) * 6.2831853;
        float ca = cos(ang), sa = sin(ang);
        mat2 rot = mat2(ca, -sa, sa, ca);

        float radius = clamp(-pC.z * 0.055, 0.65, 2.2);
        float occ = 0.0;
        for(int i = 0; i < 8; i++){
          float fi = float(i) + 0.5;
          float r = mix(0.18, 1.0, (fi / 8.0) * (fi / 8.0));
          float phi = fi * 2.3999632;
          vec2 disk = rot * vec2(cos(phi), sin(phi));
          float z = 0.25 + 0.75 * hash12(gl_FragCoord.xy + vec2(fi * 13.7, fi * 7.3));
          vec3 dir = normalize(T * disk.x + B * disk.y + N * z);
          vec3 sPos = pC + dir * (r * radius);
          vec4 sClip = uProj * vec4(sPos, 1.0);
          vec2 sUv = (sClip.xy / sClip.w) * 0.5 + 0.5;
          if(sUv.x >= 0.0 && sUv.x <= 1.0 && sUv.y >= 0.0 && sUv.y <= 1.0){
            float sd = texture(uDepthTex, sUv).r;
            vec3 gPos = getViewPos(sUv, sd);
            float dz = gPos.z - sPos.z;
            float rangeCheck = smoothstep(0.0, 1.0, radius / max(abs(pC.z - gPos.z), 0.001));
            occ += (dz >= 0.035 ? 1.0 : 0.0) * rangeCheck;
          }
        }
        float ao = mix(1.0, 1.0 - (occ / 8.0) * 0.68, distFade);
        fragColor = vec4(ao, ao, ao, 1.0);
      }
    `,
      "",
      GLSL_NOISE,
    );

    progs.ssaoBlur = createProgram(
      gl,
      fsQuadVS,
      `
      uniform sampler2D uSsaoTex, uDepthTex;
      in vec2 vUv; out vec4 fragColor;
      float linDepth(float d){ return (0.2 * 1200.0) / (1200.0 - d * (1200.0 - 0.2)); }
      void main(){
        vec2 ts = 1.0 / vec2(textureSize(uSsaoTex, 0));
        float cD = linDepth(texture(uDepthTex, vUv).r);
        float sum = 0.0, wSum = 0.0;
        for(int y = -1; y <= 1; y++){
          for(int x = -1; x <= 1; x++){
            vec2 suv = vUv + vec2(float(x), float(y)) * ts;
            float sD = linDepth(texture(uDepthTex, suv).r);
            float w = exp(-abs(sD - cD) * 1.4);
            sum += texture(uSsaoTex, suv).r * w;
            wSum += w;
          }
        }
        fragColor = vec4(vec3(sum / max(wSum, 1e-4)), 1.0);
      }
    `,
    );

    progs.composite = createProgram(
      gl,
      fsQuadVS,
      `
      uniform sampler2D uSceneTex, uBloomTex, uRayTex, uDepthTex, uSsaoTex;
      uniform float uExposure, uTime, uUnderwater, uDofAmount, uFocusDist, uRayGain, uSunFlare, uPainterFlash, uSsaoStrength, uTrueSight, uPainterGhost;
      uniform vec2 uSunUV;
      uniform vec4 uSubsystems;
      in vec2 vUv; out vec4 fragColor;
      vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
      float linDepth(float d){ return (0.2 * 1200.0) / (1200.0 - d * (1200.0 - 0.2)); }
      void main(){
        vec2 uv = vUv;
        if(uUnderwater > 0.01) uv += vec2(sin(uv.y*24.0+uTime*3.2), cos(uv.x*20.0+uTime*2.8)) * 0.004 * uUnderwater;
        vec3 scene = texture(uSceneTex, uv).rgb;
        // 5-tap Contrast Adaptive Sharpening (CAS) to keep foliage/bark crisp under adaptive DPR
        vec2 sz = vec2(textureSize(uSceneTex, 0));
        vec2 ts = 1.0 / sz;
        vec3 sN = texture(uSceneTex, uv + vec2(0.0, ts.y)).rgb;
        vec3 sS = texture(uSceneTex, uv - vec2(0.0, ts.y)).rgb;
        vec3 sE = texture(uSceneTex, uv + vec2(ts.x, 0.0)).rgb;
        vec3 sW = texture(uSceneTex, uv - vec2(ts.x, 0.0)).rgb;
        vec3 mn = min(scene, min(min(sN, sS), min(sE, sW)));
        vec3 mx = max(scene, max(max(sN, sS), max(sE, sW)));
        vec3 amp = clamp(min(mn, 2.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0);
        amp *= smoothstep(0.012, 0.085, mx);
        vec3 wCas = -0.10 * sqrt(amp);
        scene = max((scene + (sN + sS + sE + sW) * wCas) / (1.0 + 4.0 * wCas), vec3(0.0));
        if(uDofAmount > 0.01){
          float cD = linDepth(texture(uDepthTex, uv).r);
          float coc = clamp(abs(cD - uFocusDist) / max(uFocusDist * 0.55, 2.5), 0.0, 1.0) * uDofAmount;
          if(coc > 0.02){
            vec2 rad = vec2(sz.y / sz.x, 1.0) * coc * 0.0095;
            vec3 acc = scene; float wSum = 1.0;
            for(int i = 0; i < 12; i++){
              float fi = float(i) + 0.5;
              float r = sqrt(fi / 12.0), a = fi * 2.3999632;
              vec2 off = vec2(cos(a), sin(a)) * r * rad;
              vec3 s = texture(uSceneTex, clamp(uv + off, 0.002, 0.998)).rgb;
              float w = 1.0 + dot(s, vec3(0.21, 0.72, 0.07)) * 0.45;
              acc += s * w; wSum += w;
            }
            scene = acc / wSum;
          }
        }
        scene *= mix(1.0, texture(uSsaoTex, uv).r, uSsaoStrength);
        float opt = clamp(uSubsystems.y, 0.0, 1.0);
        float bloomGain = mix(0.22, 0.48, opt);
        float rayGain = uRayGain * mix(0.35, 1.0, opt);
        vec3 rayAdd = min(texture(uRayTex, uv).rgb * rayGain, vec3(0.28));
        vec3 col = scene + texture(uBloomTex, uv).rgb * bloomGain + rayAdd;
        if(uSunFlare > 0.01){
          vec2 dv = (uv - uSunUV) * vec2(sz.x / sz.y, 1.0);
          float dSun = length(dv);
          float halo = exp(-dSun * 7.2) * 0.14 + exp(-abs(dSun - 0.18) * 28.0) * 0.038;
          float occGlow = clamp(dot(texture(uRayTex, clamp(uSunUV, 0.01, 0.99)).rgb, vec3(0.33)), 0.0, 0.85);
          vec3 flareAdd = vec3(1.0, 0.82, 0.52) * halo * uSunFlare * (0.35 + 0.65 * occGlow);
          col += min(flareAdd, vec3(0.22));
        }
        if(uUnderwater > 0.01) col = mix(col, col * vec3(0.32, 0.72, 0.82) + vec3(0.02, 0.12, 0.16), uUnderwater * 0.65);
        col = aces(col * uExposure);
        // Act 2 "Painter's Eye" (OPTICAL_FILTER: PAINTERLY_04) grade + Blueprint-to-Gold Awakening Flash
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(luma), col, mix(0.92, 1.14, opt));
        col *= mix(vec3(0.95, 0.98, 1.04), vec3(1.03, 1.01, 0.96), opt);
        if(uTrueSight > 0.001){
          col = mix(col, col * vec3(1.04, 0.98, 0.90), uTrueSight * 0.55);
        }
        if(uPainterGhost > 0.001){
          float gC = linDepth(texture(uDepthTex, uv).r);
          float gR = linDepth(texture(uDepthTex, uv + vec2(ts.x * 2.0, 0.0)).r);
          float gU = linDepth(texture(uDepthTex, uv + vec2(0.0, ts.y * 2.0)).r);
          float gEdge = clamp((abs(gR - gC) + abs(gU - gC)) / max(gC * 0.08, 0.35), 0.0, 1.0);
          col += vec3(0.45, 0.88, 0.92) * gEdge * 0.18 * uPainterGhost;
          float edgeGlow = smoothstep(0.28, 0.72, length(vUv - 0.5));
          col = mix(col, col * vec3(1.04, 1.01, 0.94) + vec3(0.02, 0.05, 0.06), edgeGlow * 0.35 * uPainterGhost);
        }
        if(uPainterFlash > 0.002){
          float dC = linDepth(texture(uDepthTex, uv).r);
          float dR = linDepth(texture(uDepthTex, uv + vec2(ts.x * 2.0, 0.0)).r);
          float dU = linDepth(texture(uDepthTex, uv + vec2(0.0, ts.y * 2.0)).r);
          float edge = clamp((abs(dR - dC) + abs(dU - dC)) / max(dC * 0.08, 0.35), 0.0, 1.0);
          vec3 blueprint = vec3(0.05, 0.10, 0.16) + vec3(0.58, 0.94, 0.98) * edge;
          float pf = smoothstep(0.0, 1.0, uPainterFlash);
          col = mix(col, blueprint, pf * 0.88);
        }
        float vig = 1.0 - dot(vUv - 0.5, vUv - 0.5) * 0.36;
        col *= vig;
        vec3 srgb = pow(max(col, 0.0), vec3(1.0 / 2.2));
        float d1 = hash12(gl_FragCoord.xy + fract(uTime));
        float d2 = hash12(gl_FragCoord.xy + vec2(17.1, 31.7) + fract(uTime * 1.37));
        srgb += (d1 - d2) * (1.0 / 255.0);
        fragColor = vec4(clamp(srgb, 0.0, 1.0), 1.0);
      }
    `,
      "",
      GLSL_NOISE,
    );
  }

  W.progs = progs;
  W.createProgram = createProgram;
  W.buildShaders = buildShaders;
})();
