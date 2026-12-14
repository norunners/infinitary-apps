package com.getinfinitary.app.scene

/**
 * The scene pen's OpenGL ES 3.0 shaders (`ScenePenGles`), ported from the iPhone's Metal `ScenePenShaders`. Every shape
 * the painters draw arrives as one instance record - a quad that bounds it, the shape's exact geometry in target pixels
 * and its paint - and its coverage comes from distance to the shape, measured as a one-pixel box filter, as Core
 * Graphics' and Skia's coverage is. The attribute order matches `PenBatch`'s instance layout float for float.
 */
internal object ScenePenShaders {
    /** The instance attributes, one vec4 each, in `PenBatch`'s order. */
    val attributes = listOf("aQuad", "aQuadV", "aGeo0", "aGeo1", "aGeo2", "aPaint", "aPaintGeo", "aColor0", "aColor1", "aColor2", "aColor3", "aStops")

    private val attributeDeclarations = attributes.withIndex().joinToString("\n") { (i, name) -> "layout(location = $i) in vec4 $name;" }

    /**
     * The quad of each instance, its corner chosen by the vertex number of a four-vertex strip. `uFlip` is 1 for the
     * frame, whose first row is the screen's top, and 0 for a layer texture, whose first row is the layer's top.
     */
    val vertex = """
        #version 300 es
        precision highp float;
        $attributeDeclarations
        uniform vec2 uViewport;
        uniform float uFlip;
        out vec2 vSt;
        flat out vec4 vQuadV;
        flat out vec4 vGeo0;
        flat out vec4 vGeo1;
        flat out vec4 vGeo2;
        flat out vec4 vPaint;
        flat out vec4 vPaintGeo;
        flat out vec4 vColor0;
        flat out vec4 vColor1;
        flat out vec4 vColor2;
        flat out vec4 vColor3;
        flat out vec4 vStops;
        void main() {
            vec2 st = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
            vec2 at = aQuad.xy + aQuad.zw * st.x + aQuadV.xy * st.y;
            float y = at.y / uViewport.y * 2.0;
            gl_Position = vec4(at.x / uViewport.x * 2.0 - 1.0, uFlip > 0.5 ? 1.0 - y : y - 1.0, 0.0, 1.0);
            vSt = st;
            vQuadV = aQuadV; vGeo0 = aGeo0; vGeo1 = aGeo1; vGeo2 = aGeo2; vPaint = aPaint; vPaintGeo = aPaintGeo;
            vColor0 = aColor0; vColor1 = aColor1; vColor2 = aColor2; vColor3 = aColor3; vStops = aStops;
        }
    """.trimIndent()

    private const val fragmentHead = """#version 300 es
        precision highp float;
        precision highp int;
        in vec2 vSt;
        flat in vec4 vQuadV;
        flat in vec4 vGeo0;
        flat in vec4 vGeo1;
        flat in vec4 vGeo2;
        flat in vec4 vPaint;
        flat in vec4 vPaintGeo;
        flat in vec4 vColor0;
        flat in vec4 vColor1;
        flat in vec4 vColor2;
        flat in vec4 vColor3;
        flat in vec4 vStops;
        uniform vec2 uViewport;
        uniform float uFlip;
        out vec4 outColor;
    """

    val fragment = fragmentHead + """
        uniform highp sampler2D uPoints;
        uniform sampler2D uProfile;

        const float kindEllipse = 0.0, kindRing = 1.0, kindSegment = 2.0;
        const int pointsWide = ${ScenePenGles.POINTS_WIDE};

        // The share of a pixel, a unit square centred on the origin, lying where dot(x, n) <= s for the unit normal n:
        // the exact area, so a slanted edge ramps over the pixel's whole width across it.
        float pixelEdge(float s, vec2 n) {
            float a = max(abs(n.x), abs(n.y)), b = min(abs(n.x), abs(n.y)), w = a + b;
            float t = s + 0.5 * w;
            if (t <= 0.0) { return 0.0; }
            if (t >= w) { return 1.0; }
            if (b < 1e-4) { return clamp(t / max(a, 1e-6), 0.0, 1.0); }
            if (t < b) { return t * t / (2.0 * a * b); }
            if (t <= a) { return (t - 0.5 * b) / a; }
            float u = w - t;
            return 1.0 - u * u / (2.0 * a * b);
        }

        // An edge's coverage: the pixel's share, or for a Lean glow (vPaint.w, a Gaussian spread in pixels) the
        // Gaussian's share past the edge, read from the pre-drawn profile, which spans four spreads each side.
        float edge(float s, vec2 n) {
            float spread = vPaint.w;
            if (spread <= 0.0) { return pixelEdge(s, n); }
            float u = clamp(s / spread / 8.0 + 0.5, 0.0, 1.0);
            return texture(uProfile, vec2(u * ${ScenePenGles.PROFILE_SIZE - 1}.0 / ${ScenePenGles.PROFILE_SIZE}.0 + 0.5 / ${ScenePenGles.PROFILE_SIZE}.0, 0.5)).r;
        }

        // The share of a pixel, centred d from a band's middle line along n, that a band reach wide each side covers.
        float band(float d, float reach, vec2 n) {
            return clamp(edge(reach - d, n) - edge(-reach - d, n), 0.0, 1.0);
        }

        vec2 unitOf(vec2 v) {
            float l = length(v);
            return l > 1e-6 ? v / l : vec2(1.0, 0.0);
        }

        // How far an ellipse's quarter curves reach in direction q, against the true circle's 1: the curves run up
        // to 0.027% outside the circle, a quarter pixel on a ring a thousand pixels across.
        float curveReach(vec2 q) {
            float u = abs(q.x), v = abs(q.y);
            if (u + v <= 0.0) { return 1.0; }
            const float k = 0.5522847498;
            float t = atan(v, u) / 1.5707963268;
            for (int n = 0; n < 3; n++) {
                float s = 1.0 - t;
                float x = s * s * s + 3.0 * s * s * t + 3.0 * s * t * t * k, y = t * t * t + 3.0 * t * t * s + 3.0 * t * s * s * k;
                float dx = 6.0 * s * t * (k - 1.0) - 3.0 * k * t * t, dy = 6.0 * s * t * (1.0 - k) + 3.0 * k * s * s;
                float f = x * v - y * u, df = dx * v - dy * u;
                if (df != 0.0) { t = clamp(t - f / df, 0.0, 1.0); }
            }
            float s = 1.0 - t;
            return length(vec2(s * s * s + 3.0 * s * s * t + 3.0 * s * t * t * k, t * t * t + 3.0 * t * t * s + 3.0 * t * s * s * k));
        }

        // Which side of the mitre line at joint a point lies on, the same expression for both pieces that meet there,
        // so each pixel belongs to exactly one of them and a translucent line never darkens at its joints.
        float side(vec2 p, vec2 before, vec2 joint, vec2 after) {
            vec2 a = joint - before, b = after - joint;
            float la = length(a), lb = length(b);
            vec2 n = (la > 0.0 ? a / la : vec2(0.0)) + (lb > 0.0 ? b / lb : vec2(0.0));
            if (dot(n, n) < 1e-10) { n = la > 0.0 ? a / la : vec2(1.0, 0.0); }
            return dot(p - joint, n);
        }

        vec2 point(int index) {
            return texelFetch(uPoints, ivec2(index % pointsWide, index / pointsWide), 0).rg;
        }

        vec4 shade(vec2 p) {
            int kind = int(vPaint.x), count = int(vPaint.y);
            if (kind == 0 || count < 2) { return vColor0; }
            float t;
            if (kind == 1) {
                float span = vPaintGeo.w - vPaintGeo.z;
                t = span != 0.0 ? (length(p - vPaintGeo.xy) - vPaintGeo.z) / span : 1.0;
            } else {
                vec2 axis = vPaintGeo.zw - vPaintGeo.xy;
                float length2 = dot(axis, axis);
                t = length2 > 0.0 ? dot(p - vPaintGeo.xy, axis) / length2 : 0.0;
            }
            vec4 colors[4] = vec4[4](vColor0, vColor1, vColor2, vColor3);
            float stops[4] = float[4](vStops.x, vStops.y, vStops.z, vStops.w);
            if (t <= stops[0]) { return colors[0]; }
            for (int k = 1; k < 4; k++) {
                if (k >= count) { break; }
                if (t <= stops[k]) {
                    float span = stops[k] - stops[k - 1];
                    return mix(colors[k - 1], colors[k], span > 0.0 ? (t - stops[k - 1]) / span : 1.0);
                }
            }
            return colors[count - 1];
        }

        void main() {
            vec2 p = uFlip > 0.5 ? vec2(gl_FragCoord.x, uViewport.y - gl_FragCoord.y) : gl_FragCoord.xy;
            float kind = vQuadV.z;
            float coverage;
            if (kind == kindEllipse) {
                vec2 q = p - vGeo0.xy, r = vGeo0.zw;
                if (abs(r.x - r.y) <= 1e-3 * max(r.x, r.y)) {
                    coverage = band(length(q), r.x * curveReach(q), unitOf(q));
                } else {
                    float reach = curveReach(q / r);
                    vec2 n = q / (r * reach), g = q / (r * r * reach * reach);
                    float d = (dot(n, n) - 1.0) / max(2.0 * length(g), 1e-6);
                    coverage = edge(-d, unitOf(g));
                }
            } else if (kind == kindRing) {
                vec2 q = p - vGeo0.xy;
                coverage = band(length(q) - vGeo0.z * curveReach(q), vGeo0.w, unitOf(q));
            } else if (kind == kindSegment) {
                vec2 a = vGeo0.xy, b = vGeo0.zw;
                int flags = int(vQuadV.w);
                bool hasPrev = (flags & 1) != 0, hasNext = (flags & 2) != 0;
                if (hasPrev && side(p, vGeo1.xy, a, b) < 0.0) { discard; }
                if (hasNext && side(p, a, b, vGeo1.zw) >= 0.0) { discard; }
                vec2 d = b - a;
                float l = length(d);
                vec2 dir = l > 0.0 ? d / l : vec2(1.0, 0.0);
                float t = dot(p - a, dir), reach = vGeo2.x;
                float capStart = vGeo2.y, capEnd = vGeo2.z;
                float lo = (hasPrev || capStart == 1.0) ? 0.0 : -1e30, hi = (hasNext || capEnd == 1.0) ? l : 1e30;
                float along = 1.0;
                // A butt end stops at its point; a square end runs half the width past it.
                if (!hasPrev && capStart != 1.0) { along *= edge(t + (capStart == 2.0 ? reach : 0.0), dir); }
                if (!hasNext && capEnd != 1.0) { along *= edge(l + (capEnd == 2.0 ? reach : 0.0) - t, dir); }
                vec2 nearest = a + dir * clamp(t, lo, hi);
                // Across the line's body the edge runs along the line; past an end, round the end.
                vec2 across = (t >= lo && t <= hi) ? vec2(-dir.y, dir.x) : unitOf(p - nearest);
                coverage = band(length(p - nearest), reach, across) * along;
            } else {
                int first = int(vGeo0.x), count = int(vGeo0.y);
                float orientation = vGeo0.z;
                coverage = 1.0;
                vec2 from = point(first);
                for (int k = 0; k < count; k++) {
                    vec2 to = point(first + (k + 1) % count);
                    vec2 e = to - from;
                    float le = length(e);
                    if (le > 0.0) {
                        float inside = orientation * (e.x * (p.y - from.y) - e.y * (p.x - from.x)) / le;
                        coverage *= edge(inside, e / le);
                        if (coverage <= 0.0) { break; }
                    }
                    from = to;
                }
            }
            if (coverage <= 0.0) { discard; }
            vec4 color = shade(p);
            float alpha = clamp(color.a, 0.0, 1.0) * coverage * vPaint.z;
            outColor = vec4(clamp(color.rgb, 0.0, 1.0) * alpha, alpha);
        }
    """.trimIndent()

    /** A blurred layer laid over its rectangle at its opacity; geo0.xy scales the quad to the part of the texture drawn. */
    val layerFragment = fragmentHead + """
        uniform sampler2D uLayer;
        void main() {
            outColor = texture(uLayer, vSt * vGeo0.xy) * vPaint.z;
        }
    """.trimIndent()

    val blurVertex = """
        #version 300 es
        precision highp float;
        void main() {
            vec2 at = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
            gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0);
        }
    """.trimIndent()

    /**
     * A frosted surface's first step: the frame under it, around it by three spreads, at a quarter of the frame's
     * size, each pixel the mean of the sixteen it covers, read as four filtered taps. Positions are the frame's own,
     * bottom up; `uOrigin` is the region's lower corner there.
     */
    val frostDownFragment = """
        #version 300 es
        precision highp float;
        uniform sampler2D uFrame;
        uniform vec2 uFrameSize;
        uniform vec2 uOrigin;
        out vec4 outColor;
        void main() {
            vec2 at = uOrigin + gl_FragCoord.xy * 4.0;
            vec4 sum = texture(uFrame, (at + vec2(-1.0, -1.0)) / uFrameSize) + texture(uFrame, (at + vec2(1.0, -1.0)) / uFrameSize)
                + texture(uFrame, (at + vec2(-1.0, 1.0)) / uFrameSize) + texture(uFrame, (at + vec2(1.0, 1.0)) / uFrameSize);
            outColor = sum * 0.25;
        }
    """.trimIndent()

    /** A frosted surface's quad, in the frame's pixels bottom up: `uRect` is its lower corner and size. */
    val frostVertex = """
        #version 300 es
        precision highp float;
        uniform vec4 uRect;
        uniform vec2 uViewport;
        void main() {
            vec2 st = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
            vec2 at = uRect.xy + uRect.zw * st;
            gl_Position = vec4(at / uViewport * 2.0 - 1.0, 0.0, 1.0);
        }
    """.trimIndent()

    /**
     * A frosted surface: the blurred scene under it, scaled back up, over its opaque base where the scene is clear,
     * the tint over both, and kept inside its rounded rectangle with a one-pixel soft edge.
     */
    val frostFragment = """
        #version 300 es
        precision highp float;
        uniform sampler2D uBlurred;
        uniform vec2 uBlurredSize;
        uniform vec2 uOrigin;
        uniform vec4 uRect;
        uniform float uRadius;
        uniform vec4 uTint;
        uniform vec4 uBase;
        out vec4 outColor;
        void main() {
            vec2 p = gl_FragCoord.xy;
            vec4 blurred = texture(uBlurred, (p - uOrigin) / 4.0 / uBlurredSize);
            vec4 under = blurred + uBase * (1.0 - blurred.a);
            vec4 color = uTint * uTint.a + vec4(under.rgb * (1.0 - uTint.a), under.a * (1.0 - uTint.a));
            color.a = uTint.a + under.a * (1.0 - uTint.a);
            vec2 halfSize = uRect.zw * 0.5;
            vec2 q = abs(p - (uRect.xy + halfSize)) - (halfSize - vec2(uRadius));
            float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
            float coverage = clamp(0.5 - d, 0.0, 1.0);
            if (coverage <= 0.0) { discard; }
            outColor = vec4(color.rgb, color.a) * coverage;
        }
    """.trimIndent()

    /** One box pass along uStep, extending the layer's edge pixels as vImage's edge-extend does. */
    val blurFragment = """
        #version 300 es
        precision highp float;
        precision highp int;
        uniform sampler2D uSource;
        uniform ivec2 uSize;
        uniform ivec2 uStep;
        uniform int uReach;
        out vec4 outColor;
        void main() {
            ivec2 at = ivec2(gl_FragCoord.xy);
            vec4 sum = vec4(0.0);
            for (int k = -uReach; k <= uReach; k++) {
                sum += texelFetch(uSource, clamp(at + uStep * k, ivec2(0), uSize - 1), 0);
            }
            outColor = sum / float(2 * uReach + 1);
        }
    """.trimIndent()
}
