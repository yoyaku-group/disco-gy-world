// Owner: lot 4 (views3d). The planet is one sphere. Which genre owns each place is worked
// out once, on the graphics card, into a picture: nearest and second nearest genre.
// The sphere then measures the two distances itself, so borders and terrace lines stay
// sharp at every zoom.

export const BAKE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

export const BAKE_FRAGMENT = /* glsl */ `
  uniform sampler2D uPlaces;
  varying vec2 vUv;
  void main() {
    float lng = (vUv.x - 0.5) * 6.2831853;
    float lat = (vUv.y - 0.5) * 3.1415927;
    vec3 p = vec3(cos(lat) * sin(lng), sin(lat), cos(lat) * cos(lng));
    float best = -2.0;
    float second = -2.0;
    int first = 0;
    int next = 0;
    for (int i = 0; i < PLACES; i++) {
      float d = dot(p, texelFetch(uPlaces, ivec2(i, 0), 0).xyz);
      if (d > best) {
        second = best;
        next = first;
        best = d;
        first = i;
      } else if (d > second) {
        second = d;
        next = i;
      }
    }
    gl_FragColor = vec4(float(first) / 255.0, float(next) / 255.0, 0.0, 1.0);
  }
`

export const PLANET_VERTEX = /* glsl */ `
  varying vec3 vPlace;
  varying vec3 vSeen;
  void main() {
    vPlace = position;
    vSeen = normalMatrix * normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const PLANET_FRAGMENT = /* glsl */ `
  uniform sampler2D uOwner;
  uniform sampler2D uPlaces;
  uniform sampler2D uColours;
  uniform float uLimit;
  varying vec3 vPlace;
  varying vec3 vSeen;

  float away(vec3 p, int i) {
    return acos(clamp(dot(p, texelFetch(uPlaces, ivec2(i, 0), 0).xyz), -1.0, 1.0));
  }

  void main() {
    vec3 p = normalize(vPlace);
    vec2 uv = vec2(atan(p.x, p.z) / 6.2831853 + 0.5, asin(clamp(p.y, -1.0, 1.0)) / 3.1415927 + 0.5);
    ivec2 size = textureSize(uOwner, 0);
    vec2 pair = texelFetch(uOwner, clamp(ivec2(uv * vec2(size)), ivec2(0), size - 1), 0).rg * 255.0;
    int a = int(pair.r + 0.5);
    int b = int(pair.g + 0.5);
    float da = away(p, a);
    float db = away(p, b);
    if (db < da) {
      a = b;
      float t = da;
      da = db;
      db = t;
    }
    float px = max(fwidth(vPlace.x) + fwidth(vPlace.y) + fwidth(vPlace.z), 0.001) / 160.0; // one pixel, in radians
    vec3 sea = vec3(0.796, 0.851, 0.867);
    vec3 colour = sea;
    float land = 1.0 - smoothstep(uLimit - px, uLimit + px, da);
    if (land > 0.0) {
      vec3 tint = texelFetch(uColours, ivec2(a, 0), 0).rgb;
      float level = da / (uLimit / 7.5);
      vec3 ground = mix(tint, vec3(1.0), max(0.05, 0.55 - floor(level) * 0.1));
      float step = fract(level);
      float edge = min(step, 1.0 - step) * (uLimit / 7.5) / px;
      if (level > 0.5) ground = mix(ground, vec3(0.196, 0.251, 0.243), 0.22 * (1.0 - smoothstep(0.4, 1.6, edge)));
      ground = mix(ground, vec3(1.0), 0.8 * (1.0 - smoothstep(0.006, 0.006 + px * 1.5, db - da)));
      colour = mix(sea, ground, land);
    } else {
      colour = mix(sea, vec3(0.353, 0.471, 0.494), 0.2 * (1.0 - smoothstep(0.0, 0.04, da - uLimit)));
    }
    float light = 0.9 + 0.12 * max(0.0, dot(normalize(vSeen), normalize(vec3(-0.35, 0.45, 0.8))));
    gl_FragColor = vec4(colour * light, 1.0);
  }
`
