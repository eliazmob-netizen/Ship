package com.aetheris.wallpaper.engine

import android.opengl.GLES30
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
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
    val customTexId: Int = 0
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

    // Vertex layout for ship.vert: pos(3), normal(3), uv(2), sailData(2) => 10 floats = 40 bytes
    private class MeshAccum(
        val partKind: Int,
        val baseColor: Vec3,
        val roughness: Float,
        val metalness: Float,
        val emissiveGlow: Float,
        val isSail: Boolean,
        val texKind: ShipTexKind
    ) {
        val verts = ArrayList<Float>(1024)
        val indices = ArrayList<Int>(1024)

        fun addVertex(x: Float, y: Float, z: Float, nx: Float, ny: Float, nz: Float, u: Float, v: Float, w: Float, seed: Float): Int {
            val idx = verts.size / 10
            verts.add(x); verts.add(y); verts.add(z)
            verts.add(nx); verts.add(ny); verts.add(nz)
            verts.add(u); verts.add(v)
            verts.add(w); verts.add(seed)
            return idx
        }

        fun addBox(cx: Float, cy: Float, cz: Float, sx: Float, sy: Float, sz: Float, rotXDeg: Float = 0f) {
            val hx = sx * 0.5f; val hy = sy * 0.5f; val hz = sz * 0.5f
            val rad = Math.toRadians(rotXDeg.toDouble()).toFloat()
            val c = cos(rad); val s = sin(rad)
            fun rot(lx: Float, ly: Float, lz: Float) = Vec3(cx + lx, cy + ly * c - lz * s, cz + ly * s + lz * c)
            fun rotN(nx: Float, ny: Float, nz: Float) = Vec3(nx, ny * c - nz * s, ny * s + nz * c)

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
                val rn = rotN(n.x, n.y, n.z)
                val base = verts.size / 10
                for (k in 0..3) {
                    val rp = rot(pts[k].x, pts[k].y, pts[k].z)
                    addVertex(rp.x, rp.y, rp.z, rn.x, rn.y, rn.z, uvs[k].first, uvs[k].second, 0f, 0f)
                }
                indices.add(base); indices.add(base + 1); indices.add(base + 2)
                indices.add(base); indices.add(base + 2); indices.add(base + 3)
            }
        }

        fun addCylinder(cx: Float, cy: Float, cz: Float, rBot: Float, rTop: Float, height: Float, segs: Int = 10, rotXDeg: Float = 0f) {
            val rad = Math.toRadians(rotXDeg.toDouble()).toFloat()
            val c = cos(rad); val s = sin(rad)
            fun tr(lx: Float, ly: Float, lz: Float) = Vec3(cx + lx, cy + ly * c - lz * s, cz + ly * s + lz * c)
            fun trN(nx: Float, ny: Float, nz: Float) = Vec3(nx, ny * c - nz * s, ny * s + nz * c)

            val half = height * 0.5f
            val base = verts.size / 10
            for (i in 0..segs) {
                val u = i.toFloat() / segs
                val ang = u * 2f * PI.toFloat()
                val ca = cos(ang); val sa = sin(ang)
                val n = trN(ca, 0f, sa)
                val pB = tr(ca * rBot, -half, sa * rBot)
                val pT = tr(ca * rTop, half, sa * rTop)
                addVertex(pB.x, pB.y, pB.z, n.x, n.y, n.z, u, 0f, 0f, 0f)
                addVertex(pT.x, pT.y, pT.z, n.x, n.y, n.z, u, 1f, 0f, 0f)
            }
            for (i in 0 until segs) {
                val b0 = base + i * 2
                indices.add(b0); indices.add(b0 + 1); indices.add(b0 + 3)
                indices.add(b0); indices.add(b0 + 3); indices.add(b0 + 2)
            }
        }

        fun addBillowingSail(cx: Float, cy: Float, cz: Float, width: Float, height: Float, belly: Float, seed: Float, segX: Int = 12, segY: Int = 10) {
            val base = verts.size / 10
            for (iy in 0..segY) {
                val v = iy.toFloat() / segY
                val y = cy + (v - 0.5f) * height
                val vPin = sin(v * PI.toFloat())
                for (ix in 0..segX) {
                    val u = ix.toFloat() / segX
                    val x = cx + (u - 0.5f) * width
                    val uPin = sin(u * PI.toFloat())
                    val zBelly = vPin * (0.28f + 0.72f * uPin) * belly
                    // Pin edges tight to yardarm & sheet corners, billow belly smoothly
                    val animWeight = vPin * (0.35f + 0.65f * uPin) * 2.2f
                    val nx = -cos(u * PI.toFloat()) * 0.25f
                    val ny = 0.08f
                    val nz = 1f
                    val len = sqrt(nx * nx + ny * ny + nz * nz)
                    addVertex(x, y, cz + zBelly, nx / len, ny / len, nz / len, u, v, animWeight, seed)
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

        fun addPennant(cx: Float, cy: Float, cz: Float, length: Float, height: Float, segX: Int = 10) {
            val base = verts.size / 10
            for (ix in 0..segX) {
                val u = ix.toFloat() / segX
                val z = cz - u * length // streams astern (-Z)
                val h = height * (1f - u * 0.75f)
                addVertex(cx, cy - h * 0.5f, z, 1f, 0f, 0f, u, 0f, 1f, 1.5f)
                addVertex(cx, cy + h * 0.5f, z, 1f, 0f, 0f, u, 1f, 1f, 1.5f)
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

            val stride = 10 * 4
            GLES30.glEnableVertexAttribArray(0)
            GLES30.glVertexAttribPointer(0, 3, GLES30.GL_FLOAT, false, stride, 0)
            GLES30.glEnableVertexAttribArray(1)
            GLES30.glVertexAttribPointer(1, 3, GLES30.GL_FLOAT, false, stride, 3 * 4)
            GLES30.glEnableVertexAttribArray(2)
            GLES30.glVertexAttribPointer(2, 2, GLES30.GL_FLOAT, false, stride, 6 * 4)
            GLES30.glEnableVertexAttribArray(3)
            GLES30.glVertexAttribPointer(3, 2, GLES30.GL_FLOAT, false, stride, 8 * 4)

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
                texKind = texKind
            )
        }
    }

    private fun buildShapedHull(hull: MeshAccum, deck: MeshAccum, length: Float, beam: Float, depth: Float, sternLift: Float) {
        val segZ = 18
        val rings = Array(segZ + 1) { iz ->
            val t = iz.toFloat() / segZ // 0 = stern (-Z), 1 = bow (+Z)
            val z = (t - 0.5f) * length
            // Tapered hull envelope (+Z bow narrow & sharp, -Z stern transom)
            val widthEnv = when {
                t > 0.72f -> cos(((t - 0.72f) / 0.28f) * PI.toFloat() * 0.5f).coerceAtLeast(0.06f)
                t < 0.16f -> 0.58f + (t / 0.16f) * 0.42f
                else -> sin(((t - 0.16f) / 0.56f) * PI.toFloat()) * 0.14f + 0.94f
            }
            val sheerY = (if (t > 0.7f) (t - 0.7f) * 8f else 0f) + (if (t < 0.35f) (0.35f - t) * sternLift else 0f)
            val hw = beam * 0.5f * widthEnv
            val keelY = -depth * (0.85f + 0.15f * widthEnv)
            Triple(z, hw, sheerY to keelY)
        }

        // Side & bottom hull planking
        val base = hull.verts.size / 10
        val profilePts = 5 // port top, port mid, keel, stbd mid, stbd top
        for (iz in 0..segZ) {
            val (z, hw, yPair) = rings[iz]
            val sheerY = yPair.first
            val keelY = yPair.second
            val u = iz.toFloat() / segZ * 4f
            val pts = arrayOf(
                Pair(Vec3(-hw, sheerY, z), Vec3(-0.92f, 0.25f, 0f)),
                Pair(Vec3(-hw * 0.76f, (sheerY + keelY) * 0.45f, z), Vec3(-0.78f, -0.5f, 0f)),
                Pair(Vec3(0f, keelY, z), Vec3(0f, -1f, 0f)),
                Pair(Vec3(hw * 0.76f, (sheerY + keelY) * 0.45f, z), Vec3(0.78f, -0.5f, 0f)),
                Pair(Vec3(hw, sheerY, z), Vec3(0.92f, 0.25f, 0f))
            )
            for (ip in 0 until profilePts) {
                val p = pts[ip].first; val n = pts[ip].second.normalized()
                hull.addVertex(p.x, p.y, p.z, n.x, n.y, n.z, u, ip / 4f, 0f, 0f)
            }
        }
        for (iz in 0 until segZ) {
            for (ip in 0 until profilePts - 1) {
                val i0 = base + iz * profilePts + ip
                hull.indices.add(i0); hull.indices.add(i0 + 1); hull.indices.add(i0 + profilePts + 1)
                hull.indices.add(i0); hull.indices.add(i0 + profilePts + 1); hull.indices.add(i0 + profilePts)
            }
        }

        // Stern transom cap
        val (_, sHw, sY) = rings[0]
        hull.addBox(0f, (sY.first + sY.second) * 0.4f, -length * 0.5f, sHw * 1.45f, (sY.first - sY.second) * 0.85f, 0.8f)

        // Deck surface
        val dBase = deck.verts.size / 10
        for (iz in 0..segZ) {
            val (z, hw, yPair) = rings[iz]
            val y = yPair.first - 0.1f
            val u = iz.toFloat() / segZ * 3f
            deck.addVertex(-hw * 0.94f, y, z, 0f, 1f, 0f, 0f, u, 0f, 0f)
            deck.addVertex(hw * 0.94f, y, z, 0f, 1f, 0f, 1f, u, 0f, 0f)
        }
        for (iz in 0 until segZ) {
            val i0 = dBase + iz * 2
            deck.indices.add(i0); deck.indices.add(i0 + 1); deck.indices.add(i0 + 3)
            deck.indices.add(i0); deck.indices.add(i0 + 3); deck.indices.add(i0 + 2)
        }
    }

    fun buildFrigate(): ShipModel {
        val hull = MeshAccum(0, Vec3(0.72f, 0.54f, 0.42f), 0.78f, 0.04f, 0f, false, ShipTexKind.WOOD)
        val deck = MeshAccum(0, Vec3(0.95f, 0.88f, 0.76f), 0.82f, 0.02f, 0f, false, ShipTexKind.DECK)
        val brass = MeshAccum(0, Vec3(0.92f, 0.74f, 0.34f), 0.32f, 0.88f, 0f, false, ShipTexKind.WHITE)
        val lanterns = MeshAccum(0, Vec3(1.0f, 0.82f, 0.45f), 0.25f, 0.1f, 1.35f, false, ShipTexKind.WHITE)
        val sails = MeshAccum(1, Vec3(1.0f, 0.98f, 0.94f), 0.92f, 0f, 0f, true, ShipTexKind.SAIL)
        val flags = MeshAccum(2, Vec3(1.0f, 0.96f, 0.96f), 0.88f, 0f, 0f, true, ShipTexKind.FLAG)

        // Frigate: sleek 48m hull facing +Z
        buildShapedHull(hull, deck, length = 48f, beam = 11.4f, depth = 6.2f, sternLift = 11f)
        // Quarterdeck & stern cabin
        hull.addBox(0f, 2.8f, -18.5f, 9.2f, 3.0f, 10f)
        hull.addBox(0f, 1.8f, 19.0f, 7.0f, 2.0f, 7.5f)
        // Bowsprit (+Z tilted forward-up)
        hull.addCylinder(0f, 4.6f, 27.5f, 0.48f, 0.20f, 16f, rotXDeg = 68f)

        // 3 Masts & Yards + Billowing Sails
        val mastSpecs = listOf(
            Triple(13.5f, 25f, 14.5f),   // Foremast
            Triple(-1.5f, 31f, 17.5f),   // Mainmast
            Triple(-15.5f, 22f, 11.5f)   // Mizzenmast
        )
        mastSpecs.forEachIndexed { idx, (mz, mHeight, sailW) ->
            hull.addCylinder(0f, mHeight * 0.5f + 0.5f, mz, 0.52f, 0.22f, mHeight)
            // Lower sail
            val lowY = 10.5f
            hull.addCylinder(0f, lowY + 4.4f, mz + 0.4f, 0.22f, 0.22f, sailW + 1.8f, rotXDeg = 90f)
            // Rotate yard along X instead of Z: addBox is simpler & crisp
            hull.addBox(0f, lowY + 4.3f, mz + 0.4f, sailW + 2.0f, 0.42f, 0.42f)
            sails.addBillowingSail(0f, lowY, mz + 0.6f, sailW, 8.2f, 2.6f, seed = idx * 1.7f)

            // Topsail
            val topY = 19.8f
            hull.addBox(0f, topY + 3.4f, mz + 0.4f, sailW * 0.78f + 1.4f, 0.36f, 0.36f)
            sails.addBillowingSail(0f, topY, mz + 0.6f, sailW * 0.76f, 6.6f, 2.1f, seed = idx * 2.3f + 0.9f)

            // Masthead pennant
            flags.addPennant(0f, mHeight + 0.8f, mz, length = 5.5f, height = 1.6f)
        }

        // Brass trim & glowing stern lanterns
        brass.addBox(0f, 4.4f, -23.6f, 7.4f, 0.45f, 0.45f)
        lanterns.addBox(-2.8f, 4.9f, -24.1f, 0.8f, 1.3f, 0.8f)
        lanterns.addBox(2.8f, 4.9f, -24.1f, 0.8f, 1.3f, 0.8f)

        return ShipModel(
            listOf(hull, deck, brass, lanterns, sails, flags).map { it.toGpuSubMesh() },
            buildCarrierCloud(scaleWidth = 1.0f)
        )
    }

    fun buildGalleon(): ShipModel {
        val hull = MeshAccum(0, Vec3(0.68f, 0.48f, 0.34f), 0.76f, 0.04f, 0f, false, ShipTexKind.WOOD)
        val deck = MeshAccum(0, Vec3(0.94f, 0.86f, 0.72f), 0.82f, 0.02f, 0f, false, ShipTexKind.DECK)
        val gold = MeshAccum(0, Vec3(0.96f, 0.78f, 0.30f), 0.28f, 0.92f, 0f, false, ShipTexKind.WHITE)
        val lanterns = MeshAccum(0, Vec3(1.0f, 0.82f, 0.40f), 0.25f, 0.1f, 1.6f, false, ShipTexKind.WHITE)
        val sails = MeshAccum(1, Vec3(1.0f, 0.98f, 0.95f), 0.90f, 0f, 0f, true, ShipTexKind.GALLEON_SAIL)
        val flags = MeshAccum(2, Vec3(1.0f, 0.96f, 0.96f), 0.88f, 0f, 0f, true, ShipTexKind.FLAG)

        // Grand Galleon: broader 54m hull with high forecastle & double-tier stern castle
        buildShapedHull(hull, deck, length = 54f, beam = 14.2f, depth = 7.4f, sternLift = 15f)
        // Forecastle & high stern castle
        hull.addBox(0f, 2.8f, 20.5f, 8.8f, 3.8f, 9.5f)
        hull.addBox(0f, 3.6f, -19.5f, 11.4f, 5.2f, 13.0f)
        hull.addBox(0f, 7.0f, -22.2f, 9.6f, 3.2f, 7.5f)
        // Gilded stern gallery trim & bow figurehead beam
        gold.addBox(0f, 5.8f, -26.2f, 9.8f, 0.6f, 0.5f)
        gold.addBox(0f, 8.6f, -26.1f, 8.6f, 0.55f, 0.5f)
        gold.addBox(0f, 4.2f, 26.2f, 1.4f, 2.2f, 2.4f)

        // Bowsprit + spritsail
        hull.addCylinder(0f, 5.8f, 30.5f, 0.58f, 0.24f, 17f, rotXDeg = 66f)
        sails.addBillowingSail(0f, 5.2f, 32.5f, 7.6f, 4.5f, 1.4f, seed = 0.4f)

        // 3 Towering Masts with royal cross crests on main & fore sails
        val masts = listOf(
            Triple(14.5f, 28f, 16.5f),
            Triple(-1.0f, 35f, 20.0f),
            Triple(-18.0f, 25f, 12.8f)
        )
        masts.forEachIndexed { idx, (mz, mHeight, sailW) ->
            hull.addCylinder(0f, mHeight * 0.5f + 1.0f, mz, 0.62f, 0.26f, mHeight)
            // Crow's nest
            hull.addCylinder(0f, mHeight * 0.55f, mz, 1.6f, 1.8f, 1.1f, segs = 8)

            // Course (lower) sail
            val lowY = 12.5f
            hull.addBox(0f, lowY + 5.0f, mz + 0.5f, sailW + 2.4f, 0.5f, 0.5f)
            sails.addBillowingSail(0f, lowY, mz + 0.7f, sailW, 9.4f, 3.2f, seed = idx * 1.9f + 0.5f)

            // Topsail
            val topY = 23.0f
            hull.addBox(0f, topY + 3.8f, mz + 0.5f, sailW * 0.76f + 1.6f, 0.42f, 0.42f)
            sails.addBillowingSail(0f, topY, mz + 0.7f, sailW * 0.74f, 7.2f, 2.3f, seed = idx * 2.7f)

            // Topgallant on fore & main
            if (idx < 2) {
                val galY = 30.2f
                hull.addBox(0f, galY + 2.4f, mz + 0.5f, sailW * 0.52f + 1.2f, 0.34f, 0.34f)
                sails.addBillowingSail(0f, galY, mz + 0.7f, sailW * 0.5f, 4.4f, 1.5f, seed = idx * 3.1f)
            }

            flags.addPennant(0f, mHeight + 1.5f, mz, length = 6.8f, height = 1.9f)
        }

        // Triple gilded stern lanterns
        lanterns.addBox(-3.6f, 9.8f, -26.5f, 1.0f, 1.6f, 1.0f)
        lanterns.addBox(0f, 10.4f, -26.8f, 1.2f, 1.9f, 1.2f)
        lanterns.addBox(3.6f, 9.8f, -26.5f, 1.0f, 1.6f, 1.0f)

        return ShipModel(
            listOf(hull, deck, gold, lanterns, sails, flags).map { it.toGpuSubMesh() },
            buildCarrierCloud(scaleWidth = 1.15f)
        )
    }

    /**
     * Generates the fluffy supporting cumulus cloud cradle directly beneath the keel & trailing aft.
     * Matches carrier_cloud.vert attributes: pos(3), normal(3), puffCenter(3), puffSeed(1), puffAlpha(1) => 11 floats.
     */
    fun buildCarrierCloud(scaleWidth: Float = 1.0f): CarrierCloudMesh {
        val puffs = ArrayList<CloudPuff>()
        // Core cradle under hull
        for (i in 0..22) {
            val t = i / 22f
            val z = 25f - t * 62f // from bow (+25) back to trailing wake (-37)
            val wave = sin(t * 9.5f) * 3.8f
            val spread = (1.0f - t * 0.15f) * scaleWidth
            val cy = -7.6f - t * 2.2f - cos(t * 5f) * 1.1f
            puffs.add(CloudPuff(wave * 0.55f, cy, z, 9.2f * spread, 4.6f, 7.4f, i * 1.37f, (0.78f - t * 0.25f).coerceIn(0.28f, 0.85f)))
            if (i % 2 == 0) {
                puffs.add(CloudPuff(-8.8f * spread + wave * 0.4f, cy - 0.8f, z - 1.2f, 7.6f * spread, 4.1f, 6.8f, i * 2.13f + 0.5f, 0.56f))
                puffs.add(CloudPuff(8.8f * spread - wave * 0.4f, cy - 0.8f, z - 1.2f, 7.6f * spread, 4.1f, 6.8f, i * 2.71f + 1.1f, 0.56f))
            }
        }

        val latSeg = 7
        val lonSeg = 10
        val floats = ArrayList<Float>(puffs.size * (latSeg + 1) * (lonSeg + 1) * 11)
        val idxList = ArrayList<Int>(puffs.size * latSeg * lonSeg * 6)

        for (p in puffs) {
            val base = floats.size / 11
            for (iy in 0..latSeg) {
                val phi = (iy.toFloat() / latSeg) * PI.toFloat()
                val sp = sin(phi); val cp = cos(phi)
                for (ix in 0..lonSeg) {
                    val theta = (ix.toFloat() / lonSeg) * 2f * PI.toFloat()
                    val nx = sp * cos(theta)
                    val ny = cp
                    val nz = sp * sin(theta)
                    val px = p.cx + nx * p.rx
                    val py = p.cy + ny * p.ry
                    val pz = p.cz + nz * p.rz
                    floats.add(px); floats.add(py); floats.add(pz)
                    floats.add(nx); floats.add(ny); floats.add(nz)
                    floats.add(p.cx); floats.add(p.cy); floats.add(p.cz)
                    floats.add(p.seed); floats.add(p.alpha)
                }
            }
            val row = lonSeg + 1
            for (iy in 0 until latSeg) {
                for (ix in 0 until lonSeg) {
                    val i0 = base + iy * row + ix
                    idxList.add(i0); idxList.add(i0 + 1); idxList.add(i0 + row + 1)
                    idxList.add(i0); idxList.add(i0 + row + 1); idxList.add(i0 + row)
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
        GLES30.glEnableVertexAttribArray(0)
        GLES30.glVertexAttribPointer(0, 3, GLES30.GL_FLOAT, false, stride, 0)
        GLES30.glEnableVertexAttribArray(1)
        GLES30.glVertexAttribPointer(1, 3, GLES30.GL_FLOAT, false, stride, 3 * 4)
        GLES30.glEnableVertexAttribArray(2)
        GLES30.glVertexAttribPointer(2, 3, GLES30.GL_FLOAT, false, stride, 6 * 4)
        GLES30.glEnableVertexAttribArray(3)
        GLES30.glVertexAttribPointer(3, 1, GLES30.GL_FLOAT, false, stride, 9 * 4)
        GLES30.glEnableVertexAttribArray(4)
        GLES30.glVertexAttribPointer(4, 1, GLES30.GL_FLOAT, false, stride, 10 * 4)

        GLES30.glBindVertexArray(0)
        return CarrierCloudMesh(vaos[0], bufs[0], bufs[1], idxList.size)
    }
}
