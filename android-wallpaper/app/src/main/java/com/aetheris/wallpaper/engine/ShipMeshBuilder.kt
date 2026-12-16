package com.aetheris.wallpaper.engine

import android.opengl.GLES30
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin
import kotlin.math.sqrt

data class ShipSubMesh(
    val vao: Int,
    val vbo: Int,
    val ibo: Int,
    val indexCount: Int,
    val partKind: Int, // 0 = rigid, 1 = sail, 2 = flag
    val baseColor: Vec3,
    val roughness: Float,
    val metalness: Float,
    val emissiveGlow: Float,
    val isSail: Boolean,
    val texKind: ShipTexKind,
    val customTexId: Int = 0,
    val hasColors: Boolean = false,
    val isLines: Boolean = false
)

data class CarrierCloudMesh(
    val vao: Int,
    val vbo: Int,
    val ibo: Int,
    val indexCount: Int
)

class ShipModel(
    val subMeshes: List<ShipSubMesh>,
    val carrierCloud: CarrierCloudMesh
) {
    fun release() {
        val vaos = IntArray(subMeshes.size + 1)
        val bufs = IntArray((subMeshes.size + 1) * 2)
        subMeshes.forEachIndexed { idx, m ->
            vaos[idx] = m.vao
            bufs[idx * 2] = m.vbo
            bufs[idx * 2 + 1] = m.ibo
            if (m.customTexId != 0) {
                GLES30.glDeleteTextures(1, intArrayOf(m.customTexId), 0)
            }
        }
        vaos[subMeshes.size] = carrierCloud.vao
        bufs[subMeshes.size * 2] = carrierCloud.vbo
        bufs[subMeshes.size * 2 + 1] = carrierCloud.ibo
        GLES30.glDeleteVertexArrays(vaos.size, vaos, 0)
        GLES30.glDeleteBuffers(bufs.size, bufs, 0)
    }
}

object ShipMeshBuilder {

    private data class HullStation(
        val z: Float,
        val keelY: Float,
        val halfBeam: Float,
        val bulgeBeam: Float,
        val deckY: Float,
        val railY: Float
    )

    private data class HullPalette(
        val waterline: Vec3,
        val lowerOak: Vec3,
        val gunStripe: Vec3,
        val upperTrim: Vec3,
        val rail: Vec3,
        val deck: Vec3
    )

    private data class MastConfig(
        val z: Float,
        val baseY: Float,
        val height: Float,
        val rad: Float,
        val scale: Float
    )

    private data class CloudPuff(
        val cx: Float,
        val cy: Float,
        val cz: Float,
        val rx: Float,
        val ry: Float,
        val rz: Float,
        val seed: Float,
        val alpha: Float
    )

    private fun hexColor(rgb: Int): Vec3 = Vec3(
        ((rgb shr 16) and 0xFF) / 255f,
        ((rgb shr 8) and 0xFF) / 255f,
        (rgb and 0xFF) / 255f
    )

    private fun lerpVec3(a: Vec3, b: Vec3, t: Float): Vec3 =
        Vec3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t)

    private fun lerpFloat(a: Float, b: Float, t: Float): Float = a + (b - a) * t

    // Vertex layout: pos(3), normal(3), uv(2), sailData(2), color(3) => 13 floats = 52 bytes
    private class MeshAccum(
        val partKind: Int,
        val baseColor: Vec3,
        val roughness: Float,
        val metalness: Float,
        val emissiveGlow: Float,
        val isSail: Boolean,
        val texKind: ShipTexKind,
        val isLines: Boolean = false
    ) {
        val verts = ArrayList<Float>(1024)
        val indices = ArrayList<Int>(1024)

        fun addVertex(
            x: Float, y: Float, z: Float,
            nx: Float, ny: Float, nz: Float,
            u: Float, v: Float,
            w: Float, seed: Float,
            col: Vec3 = Vec3(1f, 1f, 1f)
        ): Int {
            val idx = verts.size / 13
            verts.add(x); verts.add(y); verts.add(z)
            verts.add(nx); verts.add(ny); verts.add(nz)
            verts.add(u); verts.add(v)
            verts.add(w); verts.add(seed)
            verts.add(col.x); verts.add(col.y); verts.add(col.z)
            return idx
        }

        fun addTri(a: Vec3, b: Vec3, c: Vec3, ca: Vec3, cb: Vec3, cc: Vec3, ua: Pair<Float, Float>, ub: Pair<Float, Float>, uc: Pair<Float, Float>) {
            val e1 = b - a
            val e2 = c - a
            val nRaw = e1.cross(e2)
            val n = if (nRaw.length() < 1e-5f) Vec3(0f, 1f, 0f) else nRaw.normalized()
            val i0 = addVertex(a.x, a.y, a.z, n.x, n.y, n.z, ua.first, ua.second, 0f, 0f, ca)
            val i1 = addVertex(b.x, b.y, b.z, n.x, n.y, n.z, ub.first, ub.second, 0f, 0f, cb)
            val i2 = addVertex(c.x, c.y, c.z, n.x, n.y, n.z, uc.first, uc.second, 0f, 0f, cc)
            indices.add(i0); indices.add(i1); indices.add(i2)
        }

        fun addLine(a: Vec3, b: Vec3, col: Vec3 = Vec3(1f, 1f, 1f)) {
            val i0 = addVertex(a.x, a.y, a.z, 0f, 1f, 0f, 0f, 0f, 0f, 0f, col)
            val i1 = addVertex(b.x, b.y, b.z, 0f, 1f, 0f, 1f, 0f, 0f, 0f, col)
            indices.add(i0); indices.add(i1)
        }

        private fun transformPt(p: Vec3, cx: Float, cy: Float, cz: Float, rx: Float, ry: Float, rz: Float): Vec3 {
            // Apply Z -> X -> Y Euler rotation
            val czr = cos(rz); val szr = sin(rz)
            val x1 = p.x * czr - p.y * szr
            val y1 = p.x * szr + p.y * czr
            val z1 = p.z

            val cxr = cos(rx); val sxr = sin(rx)
            val y2 = y1 * cxr - z1 * sxr
            val z2 = y1 * sxr + z1 * cxr
            val x2 = x1

            val cyr = cos(ry); val syr = sin(ry)
            val x3 = x2 * cyr + z2 * syr
            val z3 = -x2 * syr + z2 * cyr
            val y3 = y2

            return Vec3(cx + x3, cy + y3, cz + z3)
        }

        private fun transformNormal(n: Vec3, rx: Float, ry: Float, rz: Float): Vec3 =
            transformPt(n, 0f, 0f, 0f, rx, ry, rz).normalized()

        fun addBox(
            cx: Float, cy: Float, cz: Float,
            sx: Float, sy: Float, sz: Float,
            rotXRad: Float = 0f, rotYRad: Float = 0f, rotZRad: Float = 0f,
            col: Vec3 = Vec3(1f, 1f, 1f)
        ) {
            val hx = sx * 0.5f; val hy = sy * 0.5f; val hz = sz * 0.5f
            val faces = arrayOf(
                Pair(arrayOf(Vec3(-hx, -hy, hz), Vec3(hx, -hy, hz), Vec3(hx, hy, hz), Vec3(-hx, hy, hz)), Vec3(0f, 0f, 1f)),
                Pair(arrayOf(Vec3(hx, -hy, -hz), Vec3(-hx, -hy, -hz), Vec3(-hx, hy, -hz), Vec3(hx, hy, -hz)), Vec3(0f, 0f, -1f)),
                Pair(arrayOf(Vec3(hx, -hy, hz), Vec3(hx, -hy, -hz), Vec3(hx, hy, -hz), Vec3(hx, hy, hz)), Vec3(1f, 0f, 0f)),
                Pair(arrayOf(Vec3(-hx, -hy, -hz), Vec3(-hx, -hy, hz), Vec3(-hx, hy, hz), Vec3(-hx, hy, -hz)), Vec3(-1f, 0f, 0f)),
                Pair(arrayOf(Vec3(-hx, hy, hz), Vec3(hx, hy, hz), Vec3(hx, hy, -hz), Vec3(-hx, hy, -hz)), Vec3(0f, 1f, 0f)),
                Pair(arrayOf(Vec3(-hx, -hy, -hz), Vec3(hx, -hy, -hz), Vec3(hx, -hy, hz), Vec3(-hx, -hy, hz)), Vec3(0f, -1f, 0f))
            )
            val uvs = arrayOf(0f to 0f, 1f to 0f, 1f to 1f, 0f to 1f)
            for ((pts, n) in faces) {
                val rn = transformNormal(n, rotXRad, rotYRad, rotZRad)
                val base = verts.size / 13
                for (k in 0..3) {
                    val rp = transformPt(pts[k], cx, cy, cz, rotXRad, rotYRad, rotZRad)
                    addVertex(rp.x, rp.y, rp.z, rn.x, rn.y, rn.z, uvs[k].first, uvs[k].second, 0f, 0f, col)
                }
                indices.add(base); indices.add(base + 1); indices.add(base + 2)
                indices.add(base); indices.add(base + 2); indices.add(base + 3)
            }
        }

        fun addCylinder(
            cx: Float, cy: Float, cz: Float,
            rTop: Float, rBot: Float, height: Float,
            segs: Int = 10,
            rotXRad: Float = 0f, rotYRad: Float = 0f, rotZRad: Float = 0f,
            col: Vec3 = Vec3(1f, 1f, 1f)
        ) {
            val half = height * 0.5f
            val base = verts.size / 13
            for (i in 0..segs) {
                val u = i.toFloat() / segs
                val ang = u * 2f * PI.toFloat()
                val ca = cos(ang); val sa = sin(ang)
                val n = transformNormal(Vec3(ca, 0f, sa), rotXRad, rotYRad, rotZRad)
                val pB = transformPt(Vec3(ca * rBot, -half, sa * rBot), cx, cy, cz, rotXRad, rotYRad, rotZRad)
                val pT = transformPt(Vec3(ca * rTop, half, sa * rTop), cx, cy, cz, rotXRad, rotYRad, rotZRad)
                addVertex(pB.x, pB.y, pB.z, n.x, n.y, n.z, u, 0f, 0f, 0f, col)
                addVertex(pT.x, pT.y, pT.z, n.x, n.y, n.z, u, 1f, 0f, 0f, col)
            }
            for (i in 0 until segs) {
                val b0 = base + i * 2
                indices.add(b0); indices.add(b0 + 1); indices.add(b0 + 3)
                indices.add(b0); indices.add(b0 + 3); indices.add(b0 + 2)
            }
        }

        fun addCone(
            cx: Float, cy: Float, cz: Float,
            radius: Float, height: Float, segs: Int = 7,
            rotXRad: Float = 0f, rotYRad: Float = 0f, rotZRad: Float = 0f,
            col: Vec3 = Vec3(1f, 1f, 1f)
        ) {
            addCylinder(cx, cy, cz, rTop = 0.04f, rBot = radius, height = height, segs = segs, rotXRad = rotXRad, rotYRad = rotYRad, rotZRad = rotZRad, col = col)
        }

        fun addOctaLantern(cx: Float, cy: Float, cz: Float, r: Float = 0.68f, col: Vec3 = Vec3(1f, 1f, 1f)) {
            val pts = arrayOf(
                Vec3(0f, r * 1.25f, 0f),
                Vec3(0f, -r * 1.25f, 0f),
                Vec3(r, 0f, 0f),
                Vec3(0f, 0f, r),
                Vec3(-r, 0f, 0f),
                Vec3(0f, 0f, -r)
            )
            val c = Vec3(cx, cy, cz)
            for (k in 0..3) {
                val a = pts[2 + k] + c
                val b = pts[2 + ((k + 1) % 4)] + c
                addTri(pts[0] + c, b, a, col, col, col, 0.5f to 1f, 1f to 0.5f, 0f to 0.5f)
                addTri(pts[1] + c, a, b, col, col, col, 0.5f to 0f, 0f to 0.5f, 1f to 0.5f)
            }
        }

        fun addTorus(
            cx: Float, cy: Float, cz: Float,
            majorR: Float, minorR: Float,
            radialSegs: Int = 12, tubeSegs: Int = 6,
            rotXRad: Float = 0f, rotYRad: Float = 0f, rotZRad: Float = 0f,
            arcRad: Float = (2f * PI).toFloat(),
            col: Vec3 = Vec3(1f, 1f, 1f)
        ) {
            val base = verts.size / 13
            for (j in 0..radialSegs) {
                val u = j.toFloat() / radialSegs
                val phi = u * arcRad
                val cp = cos(phi); val sp = sin(phi)
                for (i in 0..tubeSegs) {
                    val v = i.toFloat() / tubeSegs
                    val theta = v * 2f * PI.toFloat()
                    val ct = cos(theta); val st = sin(theta)
                    val px = (majorR + minorR * ct) * cp
                    val py = (majorR + minorR * ct) * sp
                    val pz = minorR * st
                    val nx = ct * cp; val ny = ct * sp; val nz = st
                    val wp = transformPt(Vec3(px, py, pz), cx, cy, cz, rotXRad, rotYRad, rotZRad)
                    val wn = transformNormal(Vec3(nx, ny, nz), rotXRad, rotYRad, rotZRad)
                    addVertex(wp.x, wp.y, wp.z, wn.x, wn.y, wn.z, u, v, 0f, 0f, col)
                }
            }
            val row = tubeSegs + 1
            for (j in 0 until radialSegs) {
                for (i in 0 until tubeSegs) {
                    val i0 = base + j * row + i
                    indices.add(i0); indices.add(i0 + row); indices.add(i0 + row + 1)
                    indices.add(i0); indices.add(i0 + row + 1); indices.add(i0 + 1)
                }
            }
        }

        fun addSquareSail(
            cx: Float, cy: Float, cz: Float,
            topW: Float, botW: Float, height: Float,
            belly: Float, seed: Float,
            rotXRad: Float = 0f, rotYRad: Float = 0f,
            segX: Int = 14, segY: Int = 12
        ) {
            val base = verts.size / 13
            for (iy in 0..segY) {
                val v = iy.toFloat() / segY
                val waistTaper = 1f - 0.035f * sin(v * PI.toFloat())
                val w = lerpFloat(botW, topW, v) * waistTaper
                val archCurve = sin(v * PI.toFloat())
                val topPin = 1f - ((v - 0.76f) / 0.24f).coerceIn(0f, 1f).let { it * it * (3f - 2f * it) }
                for (ix in 0..segX) {
                    val u = ix.toFloat() / segX
                    val sidePin = 0.30f + 0.70f * sin(u * PI.toFloat())
                    val x = (u - 0.5f) * w
                    val roach = sin(u * PI.toFloat()) * (1f - v) * height * 0.085f
                    val y = (v - 1f) * height + roach
                    val zBelly = sin(u * PI.toFloat()) * archCurve * belly
                    val wp = transformPt(Vec3(x, y, zBelly), cx, cy, cz, rotXRad, rotYRad, 0f)
                    val nx = -cos(u * PI.toFloat()) * 0.32f
                    val ny = cos(v * PI.toFloat()) * 0.16f
                    val nz = 1f
                    val wn = transformNormal(Vec3(nx, ny, nz), rotXRad, rotYRad, 0f)
                    val seamAO = 0.84f + 0.16f * sin(u * PI.toFloat()) * (0.35f + 0.65f * archCurve)
                    val animWeight = topPin * sidePin * 1.95f
                    addVertex(wp.x, wp.y, wp.z, wn.x, wn.y, wn.z, u, v, animWeight, seed, Vec3(seamAO, seamAO * 0.985f, seamAO * 0.955f))
                }
            }
            val row = segX + 1
            for (iy in 0 until segY) {
                for (ix in 0 until segX) {
                    val i0 = base + iy * row + ix
                    indices.add(i0); indices.add(i0 + 1); indices.add(i0 + row + 1)
                    indices.add(i0); indices.add(i0 + row + 1); indices.add(i0 + row)
                }
            }
        }

        fun addTriangularJib(pTop: Vec3, pFwd: Vec3, pAft: Vec3, belly: Float, seed: Float, seg: Int = 9) {
            val base = verts.size / 13
            for (i in 0..seg) {
                val u = i.toFloat() / seg
                for (j in 0..(seg - i)) {
                    val v = j.toFloat() / seg
                    val w = 1f - u - v
                    val pt = Vec3(
                        pTop.x * w + pFwd.x * u + pAft.x * v,
                        pTop.y * w + pFwd.y * u + pAft.y * v,
                        pTop.z * w + pFwd.z * u + pAft.z * v
                    )
                    val cw = sin((u + v).coerceAtMost(1f) * PI.toFloat()) * sin((w + u).coerceAtMost(1f) * PI.toFloat())
                    val wx = pt.x + cw * belly
                    val ao = 0.85f + 0.15f * cw
                    val animW = cw * 1.65f
                    addVertex(wx, pt.y, pt.z, 0.92f, 0.12f, 0.35f, u, w, animW, seed, Vec3(ao, ao * 0.985f, ao * 0.955f))
                }
            }
            var rowStart = base
            for (i in 0 until seg) {
                val rowLen = seg - i + 1
                val nextRowStart = rowStart + rowLen
                for (j in 0 until (seg - i)) {
                    val a = rowStart + j
                    val b = a + 1
                    val cIdx = nextRowStart + j
                    indices.add(a); indices.add(b); indices.add(cIdx)
                    if (j < seg - i - 1) {
                        val d = cIdx + 1
                        indices.add(b); indices.add(d); indices.add(cIdx)
                    }
                }
                rowStart = nextRowStart
            }
        }

        fun addPennant(cx: Float, cy: Float, cz: Float, length: Float, height: Float, seed: Float, segX: Int = 10) {
            val base = verts.size / 13
            for (ix in 0..segX) {
                val u = ix.toFloat() / segX
                val z = cz - u * length
                val h = height * (1f - u * 0.55f)
                addVertex(cx, cy - h * 0.5f, z, 1f, 0f, 0f, u, 0f, 1f, seed)
                addVertex(cx, cy + h * 0.5f, z, 1f, 0f, 0f, u, 1f, 1f, seed)
            }
            for (ix in 0 until segX) {
                val i0 = base + ix * 2
                indices.add(i0); indices.add(i0 + 2); indices.add(i0 + 3)
                indices.add(i0); indices.add(i0 + 3); indices.add(i0 + 1)
            }
        }

        fun toGpuSubMesh(): ShipSubMesh {
            val vb = ByteBuffer.allocateDirect(verts.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
            for (f in verts) vb.put(f)
            vb.flip()

            val ib = ByteBuffer.allocateDirect(indices.size * 4).order(ByteOrder.nativeOrder()).asIntBuffer()
            for (i in indices) ib.put(i)
            ib.flip()

            val vaos = IntArray(1); val bufs = IntArray(2)
            GLES30.glGenVertexArrays(1, vaos, 0)
            GLES30.glGenBuffers(2, bufs, 0)
            GLES30.glBindVertexArray(vaos[0])

            GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, bufs[0])
            GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, verts.size * 4, vb, GLES30.GL_STATIC_DRAW)

            GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, bufs[1])
            GLES30.glBufferData(GLES30.GL_ELEMENT_ARRAY_BUFFER, indices.size * 4, ib, GLES30.GL_STATIC_DRAW)

            val stride = 13 * 4
            GLES30.glEnableVertexAttribArray(0); GLES30.glVertexAttribPointer(0, 3, GLES30.GL_FLOAT, false, stride, 0)
            GLES30.glEnableVertexAttribArray(1); GLES30.glVertexAttribPointer(1, 3, GLES30.GL_FLOAT, false, stride, 3 * 4)
            GLES30.glEnableVertexAttribArray(2); GLES30.glVertexAttribPointer(2, 2, GLES30.GL_FLOAT, false, stride, 6 * 4)
            GLES30.glEnableVertexAttribArray(3); GLES30.glVertexAttribPointer(3, 2, GLES30.GL_FLOAT, false, stride, 8 * 4)
            GLES30.glEnableVertexAttribArray(4); GLES30.glVertexAttribPointer(4, 3, GLES30.GL_FLOAT, false, stride, 10 * 4)

            GLES30.glBindVertexArray(0)
            return ShipSubMesh(
                vao = vaos[0],
                vbo = bufs[0],
                ibo = bufs[1],
                indexCount = indices.size,
                partKind = partKind,
                baseColor = baseColor,
                roughness = roughness,
                metalness = metalness,
                emissiveGlow = emissiveGlow,
                isSail = isSail,
                texKind = texKind,
                customTexId = 0,
                hasColors = true,
                isLines = isLines
            )
        }
    }

    private fun subdivideStations(baseStations: List<HullStation>): List<HullStation> {
        val out = ArrayList<HullStation>(baseStations.size * 2)
        for (i in 0 until baseStations.size - 1) {
            val a = baseStations[i]
            val b = baseStations[i + 1]
            out.add(a)
            out.add(
                HullStation(
                    z = lerpFloat(a.z, b.z, 0.5f),
                    keelY = lerpFloat(a.keelY, b.keelY, 0.5f),
                    halfBeam = lerpFloat(a.halfBeam, b.halfBeam, 0.5f),
                    bulgeBeam = lerpFloat(a.bulgeBeam, b.bulgeBeam, 0.5f),
                    deckY = lerpFloat(a.deckY, b.deckY, 0.5f),
                    railY = lerpFloat(a.railY, b.railY, 0.5f)
                )
            )
        }
        out.add(baseStations.last())
        return out
    }

    private fun buildLoftedHull(
        hull: MeshAccum,
        deck: MeshAccum,
        stations: List<HullStation>,
        palette: HullPalette
    ) {
        val profileT = floatArrayOf(0.0f, 0.18f, 0.42f, 0.66f, 0.84f, 1.0f)

        fun evalRing(st: HullStation, side: Float): Array<Triple<Vec3, Vec3, Float>> {
            return Array(profileT.size) { idx ->
                val t = profileT[idx]
                var x = 0f
                var y = 0f
                var col = palette.waterline
                when {
                    t <= 0.18f -> {
                        val q = t / 0.18f
                        x = side * st.bulgeBeam * 0.38f * q
                        y = lerpFloat(st.keelY, st.keelY + 1.9f, q)
                        col = palette.waterline
                    }
                    t <= 0.42f -> {
                        val q = (t - 0.18f) / 0.24f
                        x = side * lerpFloat(st.bulgeBeam * 0.38f, st.bulgeBeam * 0.94f, q)
                        y = lerpFloat(st.keelY + 1.9f, st.deckY * 0.44f, q)
                        col = palette.lowerOak
                    }
                    t <= 0.66f -> {
                        val q = (t - 0.42f) / 0.24f
                        x = side * lerpFloat(st.bulgeBeam * 0.94f, st.bulgeBeam, sin(q * PI.toFloat() * 0.5f))
                        y = lerpFloat(st.deckY * 0.44f, st.deckY * 0.80f, q)
                        col = palette.gunStripe
                    }
                    t <= 0.84f -> {
                        val q = (t - 0.66f) / 0.18f
                        x = side * lerpFloat(st.bulgeBeam, st.halfBeam, q)
                        y = lerpFloat(st.deckY * 0.80f, st.deckY, q)
                        col = palette.upperTrim
                    }
                    else -> {
                        val q = (t - 0.84f) / 0.16f
                        x = side * st.halfBeam * (1.0f - q * 0.04f)
                        y = lerpFloat(st.deckY, st.railY, q)
                        col = palette.rail
                    }
                }
                Triple(Vec3(x, y, st.z), col, t * 2.2f)
            }
        }

        for (side in floatArrayOf(1f, -1f)) {
            for (s in 0 until stations.size - 1) {
                val r0 = evalRing(stations[s], side)
                val r1 = evalRing(stations[s + 1], side)
                val u0 = s * 0.45f
                val u1 = (s + 1) * 0.45f
                for (k in 0 until profileT.size - 1) {
                    val p00 = r0[k]; val p01 = r0[k + 1]
                    val p10 = r1[k]; val p11 = r1[k + 1]
                    if (side > 0f) {
                        hull.addTri(p00.first, p01.first, p11.first, p00.second, p01.second, p11.second, u0 to p00.third, u0 to p01.third, u1 to p11.third)
                        hull.addTri(p00.first, p11.first, p10.first, p00.second, p11.second, p10.second, u0 to p00.third, u1 to p11.third, u1 to p10.third)
                    } else {
                        hull.addTri(p00.first, p10.first, p11.first, p00.second, p10.second, p11.second, u0 to p00.third, u1 to p10.third, u1 to p11.third)
                        hull.addTri(p00.first, p11.first, p01.first, p00.second, p11.second, p01.second, u0 to p00.third, u1 to p11.third, u0 to p01.third)
                    }
                }
                // Solid inner bulwark lining (deckY..railY) so looking across the deck shows thick oak bulwarks
                val b00 = r0[profileT.size - 2]; val b01 = r0[profileT.size - 1]
                val b10 = r1[profileT.size - 2]; val b11 = r1[profileT.size - 1]
                val inset = -side * 0.28f
                val ib00 = Vec3(b00.first.x + inset, b00.first.y, b00.first.z)
                val ib01 = Vec3(b01.first.x + inset, b01.first.y, b01.first.z)
                val ib10 = Vec3(b10.first.x + inset, b10.first.y, b10.first.z)
                val ib11 = Vec3(b11.first.x + inset, b11.first.y, b11.first.z)
                if (side > 0f) {
                    hull.addTri(ib00, ib10, ib11, palette.rail, palette.rail, palette.rail, u0 to 0.2f, u1 to 0.2f, u1 to 0.6f)
                    hull.addTri(ib00, ib11, ib01, palette.rail, palette.rail, palette.rail, u0 to 0.2f, u1 to 0.6f, u0 to 0.6f)
                } else {
                    hull.addTri(ib00, ib11, ib10, palette.rail, palette.rail, palette.rail, u0 to 0.2f, u1 to 0.6f, u1 to 0.2f)
                    hull.addTri(ib00, ib01, ib11, palette.rail, palette.rail, palette.rail, u0 to 0.2f, u0 to 0.6f, u1 to 0.6f)
                }
            }
        }

        // Stern transom cap (outward -Z normal)
        val transomL = evalRing(stations[0], -1f)
        val transomR = evalRing(stations[0], 1f)
        for (k in 0 until profileT.size - 1) {
            hull.addTri(
                transomL[k].first, transomR[k + 1].first, transomR[k].first,
                palette.lowerOak, palette.lowerOak, palette.lowerOak,
                0f to k * 0.3f, 1f to (k + 1) * 0.3f, 1f to k * 0.3f
            )
            hull.addTri(
                transomL[k].first, transomL[k + 1].first, transomR[k + 1].first,
                palette.lowerOak, palette.lowerOak, palette.lowerOak,
                0f to k * 0.3f, 0f to (k + 1) * 0.3f, 1f to (k + 1) * 0.3f
            )
        }

        // Planked teak deck (outward +Y normal facing upward)
        val deckCol = lerpVec3(Vec3(1f, 1f, 1f), palette.deck, 0.25f)
        for (s in 0 until stations.size - 1) {
            val a = stations[s]; val b = stations[s + 1]
            val pL0 = Vec3(-a.halfBeam * 0.96f, a.deckY, a.z)
            val pR0 = Vec3(a.halfBeam * 0.96f, a.deckY, a.z)
            val pL1 = Vec3(-b.halfBeam * 0.96f, b.deckY, b.z)
            val pR1 = Vec3(b.halfBeam * 0.96f, b.deckY, b.z)
            deck.addTri(pL0, pR1, pR0, deckCol, deckCol, deckCol, 0f to s * 0.24f, 1f to (s + 1) * 0.24f, 1f to s * 0.24f)
            deck.addTri(pL0, pL1, pR1, deckCol, deckCol, deckCol, 0f to s * 0.24f, 0f to (s + 1) * 0.24f, 1f to (s + 1) * 0.24f)
        }
    }

    private fun buildShipFromSpec(
        isGalleon: Boolean,
        stations: List<HullStation>,
        palette: HullPalette,
        cannonRows: Int,
        cannonPerSide: Int,
        masts: List<MastConfig>,
        sailTexKind: ShipTexKind,
        sailTint: Vec3,
        hasSpritsail: Boolean
    ): ShipModel {
        val hull = MeshAccum(0, Vec3(1f, 1f, 1f), 0.82f, 0.05f, 0f, false, ShipTexKind.WOOD)
        val deck = MeshAccum(0, Vec3(1f, 1f, 1f), 0.86f, 0.03f, 0f, false, ShipTexKind.DECK)
        val timber = MeshAccum(0, if (isGalleon) hexColor(0x623b23) else hexColor(0x734b2f), 0.78f, 0.05f, 0f, false, ShipTexKind.WOOD)
        val mastMesh = MeshAccum(0, if (isGalleon) hexColor(0xc29c74) else hexColor(0xd0ac84), 0.72f, 0.04f, 0f, false, ShipTexKind.WOOD)
        val brass = MeshAccum(0, Vec3(0.92f, 0.74f, 0.36f), 0.30f, 0.88f, 0f, false, ShipTexKind.WHITE)
        val iron = MeshAccum(0, Vec3(0.42f, 0.45f, 0.50f), 0.50f, 0.80f, 0f, false, ShipTexKind.WHITE)
        val windows = MeshAccum(0, Vec3(1f, 0.92f, 0.80f), 0.22f, 0.18f, 1.35f, false, ShipTexKind.CABIN_WINDOW)
        val lanterns = MeshAccum(0, Vec3(1.0f, 0.86f, 0.48f), 0.22f, 0.10f, 2.2f, false, ShipTexKind.WHITE)
        val sails = MeshAccum(1, sailTint, 0.86f, 0.02f, 0f, true, sailTexKind)
        val flags = MeshAccum(2, Vec3(1f, 0.97f, 0.96f), 0.80f, 0.04f, 0f, true, ShipTexKind.FLAG)
        val rigging = MeshAccum(0, Vec3(0.20f, 0.15f, 0.11f), 0.92f, 0f, 0f, false, ShipTexKind.WHITE, isLines = true)

        val smoothStations = subdivideStations(stations)
        buildLoftedHull(hull, deck, smoothStations, palette)

        // Keel & Rudder
        timber.addBox(0f, -3.7f, -1f, 0.95f, 1.8f, 66f)
        timber.addBox(0f, 1.5f, -34.8f, 0.55f, 6.4f, 3.2f)

        // Bowsprit & Figurehead
        mastMesh.addCylinder(0f, if (isGalleon) 16.4f else 15.2f, 41.2f, 0.32f, 0.66f, 24f, segs = 10, rotXRad = (PI * 0.37).toFloat())
        brass.addCone(0f, 10.6f, 36.2f, 0.95f, 4.4f, segs = 7, rotXRad = (PI * 0.35).toFloat())

        if (hasSpritsail) {
            mastMesh.addCylinder(0f, 15.8f, 43.0f, 0.22f, 0.28f, 13.5f, segs = 8, rotZRad = (PI * 0.5).toFloat())
            sails.addSquareSail(0f, 15.6f, 43.2f, 12.2f, 13.2f, 7.6f, 2.2f, seed = 0.45f, rotXRad = 0.22f, segX = 10, segY = 8)
        }

        // Dolphin striker, headrails, catheads & anchors
        timber.addCylinder(0f, 14.5f, 43.2f, 0.14f, 0.22f, 4.2f, segs = 6, rotXRad = 0.25f)
        for (s in floatArrayOf(-1f, 1f)) {
            brass.addBox(s * 1.45f, 11.9f, 34.4f, 0.28f, 0.36f, 9.2f, rotXRad = -0.22f, rotYRad = s * -0.26f)
            timber.addBox(s * 5.0f, 11.4f, 24.5f, 2.6f, 0.48f, 0.55f, rotYRad = s * -0.35f)

            val ax = s * 5.85f; val ay = 9.3f; val az = 24.8f
            iron.addCylinder(ax, ay, az, 0.11f, 0.15f, 2.5f, segs = 6)
            iron.addTorus(ax, ay + 1.35f, az, 0.55f, 0.14f, radialSegs = 10, tubeSegs = 5, rotYRad = (PI * 0.5).toFloat())
            iron.addTorus(ax, ay - 0.5f, az, 0.92f, 0.14f, radialSegs = 8, tubeSegs = 5, rotYRad = (PI * 0.5).toFloat(), rotZRad = (-PI * 0.95).toFloat(), arcRad = (PI * 0.9).toFloat())
        }

        // Deck companionway cabin, hatches, capstan, helm wheel & ship's boat
        timber.addBox(0f, if (isGalleon) 12.6f else 10.6f, -24.5f, 6.8f, 3.2f, 9.5f)
        timber.addCylinder(0f, 9.5f, 4.0f, 1.3f, 0.95f, 7.2f, segs = 8, rotXRad = (PI * 0.5).toFloat())
        for (hz in floatArrayOf(10.8f, -8.5f)) {
            timber.addBox(0f, 8.95f, hz, 4.4f, 0.65f, 5.2f)
            iron.addBox(0f, 8.98f, hz, 3.8f, 0.72f, 4.6f)
        }
        timber.addCylinder(0f, 9.75f, -13.5f, 0.68f, 0.95f, 1.85f, segs = 8)
        val helmY = if (isGalleon) 15.2f else 12.4f
        timber.addBox(0f, helmY, -25.8f, 0.95f, 1.75f, 0.75f)
        brass.addTorus(0f, helmY + 0.85f, -25.2f, 1.05f, 0.11f, radialSegs = 14, tubeSegs = 5)

        // Stern gallery windows & quarter galleries
        val sternBaseY = if (isGalleon) 12.5f else 10.8f
        windows.addBox(0f, sternBaseY, -34.0f, if (isGalleon) 7.8f else 6.6f, 2.5f, 0.7f)
        for (s in floatArrayOf(-1f, 1f)) {
            val qx = s * (if (isGalleon) 5.25f else 4.75f)
            val qz = -31.2f
            timber.addBox(qx, sternBaseY, qz, 1.15f, 2.6f, 5.2f, rotYRad = s * 0.24f)
            windows.addBox(qx + s * 0.08f, sternBaseY + 0.1f, qz, 1.25f, 1.55f, 3.8f, rotYRad = s * 0.24f)
            brass.addCone(qx, sternBaseY + 1.9f, qz, 1.1f, 1.6f, segs = 6)
        }
        if (isGalleon) {
            windows.addBox(0f, 15.6f, -33.7f, 6.2f, 2.0f, 0.7f)
            brass.addBox(0f, 10.8f, -34.2f, 8.8f, 0.65f, 1.6f)
            brass.addBox(0f, 17.6f, -33.8f, 7.6f, 0.55f, 0.8f)
        } else {
            brass.addBox(0f, 9.2f, -34.2f, 7.4f, 0.50f, 1.1f)
            brass.addBox(0f, 13.6f, -33.8f, 6.8f, 0.45f, 0.7f)
        }

        // Lanterns
        val topSternY = if (isGalleon) 18.2f else 14.8f
        val lanternPositions = listOf(
            Vec3(0f, topSternY + 0.5f, -34.4f),
            Vec3(-2.9f, topSternY, -34.1f),
            Vec3(2.9f, topSternY, -34.1f),
            Vec3(0f, 11.4f, 15.0f),
            Vec3(0f, 10.8f, -2.5f),
            Vec3(0f, if (isGalleon) 15.0f else 12.4f, -20.5f)
        )
        for (lp in lanternPositions) {
            lanterns.addOctaLantern(lp.x, lp.y, lp.z, 0.68f)
            brass.addCone(lp.x, lp.y + 0.78f, lp.z, 0.78f, 0.72f, segs = 6)
        }

        // Broadside Cannons & Gunports
        for (row in 0 until cannonRows) {
            val rowYOffset = row * 2.15f
            for (i in 0 until cannonPerSide) {
                val z = -16.5f + i * (32.0f / max(cannonPerSide - 1, 1))
                val y = 5.9f + rowYOffset + abs(z) * 0.025f
                val beam = if (z > 10f) 7.1f else if (z < -10f) 7.5f else 9.15f
                for (s in floatArrayOf(-1f, 1f)) {
                    iron.addBox(s * (beam - 0.15f), y, z, 0.35f, 0.95f, 1.05f)
                    val targetMesh = if (row == 0) iron else brass
                    targetMesh.addCylinder(s * (beam + 0.55f), y, z, 0.21f, 0.31f, 2.15f, segs = 8, rotZRad = s * (PI * 0.5).toFloat())
                }
            }
        }

        // 3 Towering Masts, Fighting Tops, Yards, Sails, Pennants & Ratline Ladders
        val tiers = listOf(
            Triple(0.42f, 22.8f, Pair(12.2f, 3.3f)),
            Triple(0.70f, 18.0f, Pair(11.2f, 2.7f)),
            Triple(0.92f, 12.6f, Pair(8.6f, 2.0f))
        )

        masts.forEachIndexed { mIdx, mc ->
            mastMesh.addCylinder(0f, mc.baseY + mc.height * 0.5f, mc.z, mc.rad * 0.32f, mc.rad, mc.height, segs = 10, rotXRad = -0.025f)

            val topY = mc.baseY + mc.height * 0.44f
            val topZ = mc.z - mc.height * 0.44f * 0.025f
            timber.addCylinder(0f, topY, topZ, 2.2f * mc.scale, 1.5f * mc.scale, 0.58f, segs = 10)
            timber.addTorus(0f, topY + 0.65f, topZ, 2.15f * mc.scale, 0.09f, radialSegs = 10, tubeSegs = 5, rotXRad = (PI * 0.5).toFloat())

            val crossY = mc.baseY + mc.height * 0.72f
            val crossZ = mc.z - mc.height * 0.72f * 0.025f
            timber.addBox(0f, crossY, crossZ, 3.2f * mc.scale, 0.24f, 0.34f)

            tiers.forEachIndexed { tIdx, (frac, baseW, hs) ->
                val w = baseW * mc.scale
                val sailH = hs.first * mc.scale
                val belly = hs.second * mc.scale
                val yYard = mc.baseY + mc.height * frac
                val zYard = mc.z - mc.height * frac * 0.025f

                mastMesh.addCylinder(0f, yYard, zYard, 0.20f * mc.scale, 0.28f * mc.scale, w, segs = 8, rotYRad = 0.08f, rotZRad = (PI * 0.5).toFloat())
                sails.addSquareSail(
                    cx = 0f, cy = yYard - 0.15f, cz = zYard + 0.35f,
                    topW = w * 0.92f, botW = w * 1.03f, height = sailH,
                    belly = belly, seed = mIdx * 1.9f + tIdx * 0.73f,
                    rotYRad = 0.08f,
                    segX = 14, segY = 10
                )

                rigging.addLine(Vec3(-w * 0.46f, yYard, zYard), Vec3(0f, yYard + sailH * 0.42f, zYard))
                rigging.addLine(Vec3(w * 0.46f, yYard, zYard), Vec3(0f, yYard + sailH * 0.42f, zYard))
            }

            flags.addPennant(0f, mc.baseY + mc.height + 0.25f, mc.z - mc.height * 0.025f, 7.8f * mc.scale, 1.45f * mc.scale, seed = mIdx * 1.4f + 0.5f)

            // Shrouds & horizontal ratline ladder rungs
            val deckBeam = when (mIdx) { 0 -> 6.6f; 1 -> 8.3f; else -> 6.4f }
            val deckRailY = if (mIdx == 2 && isGalleon) 13.2f else 10.6f
            val bottomL = ArrayList<Vec3>(4)
            val bottomR = ArrayList<Vec3>(4)
            val topL = Vec3(-0.75f, topY, topZ)
            val topR = Vec3(0.75f, topY, topZ)

            for (s in 0..3) {
                val zDeck = mc.z - 2.6f + s * 1.75f
                val bL = Vec3(-deckBeam, deckRailY, zDeck)
                val bR = Vec3(deckBeam, deckRailY, zDeck)
                bottomL.add(bL); bottomR.add(bR)
                rigging.addLine(bL, topL)
                rigging.addLine(bR, topR)
            }
            for (r in 1..7) {
                val t = r / 8f
                rigging.addLine(lerpVec3(bottomL[0], topL, t), lerpVec3(bottomL[3], topL, t))
                rigging.addLine(lerpVec3(bottomR[0], topR, t), lerpVec3(bottomR[3], topR, t))
            }
        }

        // Triangular Fore Jibs & Aft Spanker
        val jibs = listOf(
            Triple(Vec3(0f, 42.5f, 15.5f), Vec3(0f, 19.8f, 50.0f), Vec3(0f, 15.4f, 30.5f)),
            Triple(Vec3(0f, 35.5f, 15.7f), Vec3(0f, 17.2f, 43.0f), Vec3(0f, 14.0f, 25.2f)),
            Triple(Vec3(0f, 28.0f, 16.0f), Vec3(0f, 14.6f, 37.0f), Vec3(0f, 12.8f, 22.0f))
        )
        jibs.forEachIndexed { jIdx, (a, b, c) ->
            sails.addTriangularJib(a, b, c, 1.5f, seed = 4.2f + jIdx * 0.9f)
            rigging.addLine(a, b)
        }

        sails.addTriangularJib(
            Vec3(0f, if (isGalleon) 35.0f else 32.5f, -21.2f),
            Vec3(0f, if (isGalleon) 16.5f else 14.8f, -37.2f),
            Vec3(0f, if (isGalleon) 16.0f else 14.4f, -21.0f),
            1.85f,
            seed = 6.7f
        )

        // Forestays, backstays & bowsprit bobstay
        rigging.addLine(Vec3(0f, 44.5f, 15.4f), Vec3(0f, 54.0f, -2.5f))
        rigging.addLine(Vec3(0f, 54.0f, -2.5f), Vec3(0f, 43.0f, -21.5f))
        rigging.addLine(Vec3(0f, 19.8f, 50.0f), Vec3(0f, 10.0f, 33.5f))
        rigging.addLine(Vec3(0f, 19.8f, 50.0f), Vec3(0f, 12.6f, 43.2f))
        rigging.addLine(Vec3(0f, 12.6f, 43.2f), Vec3(0f, 8.2f, 34.0f))

        // Stern Ensign
        flags.addPennant(0f, if (isGalleon) 19.0f else 15.8f, -34.4f, 6.8f, 2.7f, seed = 3.1f)

        val meshes = listOf(
            hull, deck, timber, mastMesh, brass, iron, windows, lanterns, sails, flags, rigging
        ).filter { it.indices.isNotEmpty() }.map { it.toGpuSubMesh() }

        return ShipModel(meshes, buildCarrierCloud(scaleWidth = if (isGalleon) 1.12f else 1.0f))
    }

    fun buildFrigate(): ShipModel = buildShipFromSpec(
        isGalleon = false,
        stations = listOf(
            HullStation(-34.0f, 1.5f, 4.4f, 5.2f, 12.2f, 14.4f),
            HullStation(-27.5f, -1.6f, 6.4f, 7.4f, 11.4f, 13.4f),
            HullStation(-18.0f, -3.2f, 7.8f, 8.8f, 9.6f, 11.4f),
            HullStation(-6.0f, -3.5f, 8.4f, 9.5f, 8.6f, 10.3f),
            HullStation(7.5f, -3.3f, 8.2f, 9.3f, 8.8f, 10.5f),
            HullStation(18.5f, -2.4f, 6.6f, 7.5f, 9.8f, 11.6f),
            HullStation(27.5f, -0.6f, 3.4f, 4.2f, 10.8f, 12.4f),
            HullStation(35.0f, 4.5f, 0.25f, 0.35f, 11.8f, 13.0f)
        ),
        palette = HullPalette(
            waterline = hexColor(0x3b281c),
            lowerOak = hexColor(0x62412b),
            gunStripe = hexColor(0x8d6336),
            upperTrim = hexColor(0xd0a04c),
            rail = hexColor(0x704a30),
            deck = hexColor(0x9c7852)
        ),
        cannonRows = 1,
        cannonPerSide = 9,
        masts = listOf(
            MastConfig(16.5f, 9.2f, 39.0f, 0.72f, 0.86f),
            MastConfig(-1.5f, 8.6f, 47.0f, 0.86f, 1.0f),
            MastConfig(-20.5f, 11.2f, 34.0f, 0.62f, 0.72f)
        ),
        sailTexKind = ShipTexKind.SAIL,
        sailTint = hexColor(0xfbf4e6),
        hasSpritsail = false
    )

    fun buildGalleon(): ShipModel = buildShipFromSpec(
        isGalleon = true,
        stations = listOf(
            HullStation(-34.0f, 1.8f, 4.8f, 5.8f, 16.2f, 18.8f),
            HullStation(-27.0f, -1.6f, 6.8f, 8.0f, 14.6f, 17.0f),
            HullStation(-18.0f, -3.4f, 8.2f, 9.5f, 11.4f, 13.4f),
            HullStation(-6.0f, -3.7f, 8.9f, 10.3f, 8.9f, 10.8f),
            HullStation(8.0f, -3.5f, 8.7f, 10.0f, 9.2f, 11.2f),
            HullStation(19.0f, -2.4f, 7.0f, 8.0f, 11.8f, 13.8f),
            HullStation(28.0f, -0.5f, 3.8f, 4.7f, 12.8f, 14.6f),
            HullStation(35.5f, 4.8f, 0.30f, 0.42f, 13.5f, 14.9f)
        ),
        palette = HullPalette(
            waterline = hexColor(0x332118),
            lowerOak = hexColor(0x523121),
            gunStripe = hexColor(0x8b2c2a),
            upperTrim = hexColor(0xdcb056),
            rail = hexColor(0x623925),
            deck = hexColor(0x8f6b47)
        ),
        cannonRows = 2,
        cannonPerSide = 10,
        masts = listOf(
            MastConfig(17.0f, 10.6f, 41.0f, 0.78f, 0.90f),
            MastConfig(-1.5f, 8.9f, 50.0f, 0.92f, 1.06f),
            MastConfig(-20.8f, 14.0f, 35.5f, 0.66f, 0.78f)
        ),
        sailTexKind = ShipTexKind.GALLEON_SAIL,
        sailTint = hexColor(0xf7e7ce),
        hasSpritsail = true
    )

    /**
     * Generates a sleek, low-overdraw 26-puff cumulus cloud cradle directly beneath the keel & trailing aft.
     * Matches carrier_cloud.vert attributes: pos(3), normal(3), puffCenter(3), puffSeed(1), puffAlpha(1) => 11 floats.
     */
    fun buildCarrierCloud(scaleWidth: Float = 1.0f): CarrierCloudMesh {
        val puffs = ArrayList<CloudPuff>(28)

        // 1. Main keel cumulus cushion (7 large overlapping ellipsoids -> low overdraw, rich silhouette)
        for (i in 0..6) {
            val z = -34f + i * 11.2f
            val bowTaper = 1.0f - max(0f, (z - 22f) / 30f) * 0.42f
            puffs.add(
                CloudPuff(
                    cx = sin(i * 1.9f) * 2.4f * scaleWidth,
                    cy = -5.2f + cos(i * 1.4f) * 0.9f,
                    cz = z,
                    rx = 14.5f * bowTaper * scaleWidth,
                    ry = 7.2f,
                    rz = 12.8f,
                    seed = 0.1f + i * 0.17f,
                    alpha = 0.80f
                )
            )
        }

        // 2. Port & Starboard waterline foam crests (5 pairs)
        for (i in 0..4) {
            val z = -26f + i * 13.0f
            val beam = (if (z > 18f) 7.5f else if (z < -18f) 9.5f else 12.2f) * scaleWidth
            for (side in floatArrayOf(-1f, 1f)) {
                puffs.add(
                    CloudPuff(
                        cx = side * (beam + (i % 2) * 1.8f),
                        cy = -2.4f + sin(i * 2.1f + side) * 1.1f,
                        cz = z + side * 1.4f,
                        rx = 9.8f * scaleWidth,
                        ry = 5.6f,
                        rz = 11.2f,
                        seed = 0.37f + i * 0.23f + (if (side > 0f) 0.5f else 0f),
                        alpha = 0.62f
                    )
                )
            }
        }

        // 3. Forward surging bow wave crest ahead of the stem
        puffs.add(CloudPuff(0f, -1.6f, 38f, 10.2f * scaleWidth, 5.4f, 9.2f, 0.81f, 0.64f))
        puffs.add(CloudPuff(-5.6f * scaleWidth, -2.0f, 34f, 8.0f * scaleWidth, 4.7f, 8.2f, 0.92f, 0.54f))
        puffs.add(CloudPuff(5.6f * scaleWidth, -2.0f, 34f, 8.0f * scaleWidth, 4.7f, 8.2f, 1.07f, 0.54f))

        // 4. Sweeping billowing cumulus wake streaming astern
        for (i in 0..5) {
            val z = -41f - i * 10.5f
            val spread = (4.5f + i * 2.6f) * scaleWidth
            val fade = 1.0f - i / 6.6f
            val side = if (i % 2 == 0) -1f else 1f
            puffs.add(
                CloudPuff(
                    cx = side * spread * 0.55f,
                    cy = -4.2f - i * 0.35f,
                    cz = z,
                    rx = (10.5f + i * 1.3f) * scaleWidth,
                    ry = 5.6f * (0.7f + 0.3f * fade),
                    rz = 12.2f,
                    seed = 0.52f + i * 0.31f,
                    alpha = 0.56f * fade
                )
            )
        }

        val latSeg = 8
        val lonSeg = 12
        val floats = ArrayList<Float>(puffs.size * (latSeg + 1) * (lonSeg + 1) * 11)
        val idxList = ArrayList<Int>(puffs.size * latSeg * lonSeg * 6)

        for (p in puffs) {
            val base = floats.size / 11
            for (iy in 0..latSeg) {
                val phi = (iy.toFloat() / latSeg) * PI.toFloat()
                val sp = sin(phi); val cp = cos(phi)
                for (ix in 0..lonSeg) {
                    val theta = (ix.toFloat() / lonSeg) * 2f * PI.toFloat()
                    val sx = sp * cos(theta)
                    val sy = cp
                    val sz = sp * sin(theta)
                    val px = p.cx + sx * p.rx
                    val py = p.cy + sy * p.ry
                    val pz = p.cz + sz * p.rz

                    val nx = sx / p.rx; val ny = sy / p.ry; val nz = sz / p.rz
                    val nLen = sqrt(nx * nx + ny * ny + nz * nz).coerceAtLeast(1e-5f)

                    floats.add(px); floats.add(py); floats.add(pz)
                    floats.add(nx / nLen); floats.add(ny / nLen); floats.add(nz / nLen)
                    floats.add(p.cx); floats.add(p.cy); floats.add(p.cz)
                    floats.add(p.seed); floats.add(p.alpha)
                }
            }
            val row = lonSeg + 1
            for (iy in 0 until latSeg) {
                for (ix in 0 until lonSeg) {
                    val i0 = base + iy * row + ix
                    // Outward CCW winding when facing outside (for GL_CULL_FACE back-face culling)
                    idxList.add(i0); idxList.add(i0 + row + 1); idxList.add(i0 + row)
                    idxList.add(i0); idxList.add(i0 + 1); idxList.add(i0 + row + 1)
                }
            }
        }

        val vb = ByteBuffer.allocateDirect(floats.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
        for (f in floats) vb.put(f)
        vb.flip()
        val ib = ByteBuffer.allocateDirect(idxList.size * 4).order(ByteOrder.nativeOrder()).asIntBuffer()
        for (i in idxList) ib.put(i)
        ib.flip()

        val vaos = IntArray(1); val bufs = IntArray(2)
        GLES30.glGenVertexArrays(1, vaos, 0)
        GLES30.glGenBuffers(2, bufs, 0)
        GLES30.glBindVertexArray(vaos[0])
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, bufs[0])
        GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, floats.size * 4, vb, GLES30.GL_STATIC_DRAW)
        GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, bufs[1])
        GLES30.glBufferData(GLES30.GL_ELEMENT_ARRAY_BUFFER, idxList.size * 4, ib, GLES30.GL_STATIC_DRAW)

        val stride = 11 * 4
        GLES30.glEnableVertexAttribArray(0); GLES30.glVertexAttribPointer(0, 3, GLES30.GL_FLOAT, false, stride, 0)
        GLES30.glEnableVertexAttribArray(1); GLES30.glVertexAttribPointer(1, 3, GLES30.GL_FLOAT, false, stride, 3 * 4)
        GLES30.glEnableVertexAttribArray(2); GLES30.glVertexAttribPointer(2, 3, GLES30.GL_FLOAT, false, stride, 6 * 4)
        GLES30.glEnableVertexAttribArray(3); GLES30.glVertexAttribPointer(3, 1, GLES30.GL_FLOAT, false, stride, 9 * 4)
        GLES30.glEnableVertexAttribArray(4); GLES30.glVertexAttribPointer(4, 1, GLES30.GL_FLOAT, false, stride, 10 * 4)

        GLES30.glBindVertexArray(0)
        return CarrierCloudMesh(vaos[0], bufs[0], bufs[1], idxList.size)
    }
}
