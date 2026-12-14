package com.aetheris.wallpaper.engine

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import android.opengl.GLES30
import org.json.JSONArray
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Lightweight binary glTF 2.0 (.glb) loader that extracts meshes, PBR colors/textures,
 * normalizes orientation to face +Z, and applies automatic wind-sail animation weights
 * so user-imported .glb ships sail smoothly atop the CarrierCloud.
 */
object GltfBinaryLoader {

    fun loadFromUri(context: Context, uriString: String): ShipModel? {
        return try {
            val uri = Uri.parse(uriString)
            val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return null
            parseGlb(bytes)
        } catch (_: Exception) {
            null
        }
    }

    private fun parseGlb(bytes: ByteArray): ShipModel? {
        if (bytes.size < 20) return null
        val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val magic = buf.getInt(0)
        if (magic != 0x46546C67) return null // "glTF"

        var offset = 12
        var jsonText: String? = null
        var binStart = -1
        var binLen = 0
        while (offset + 8 <= bytes.size) {
            val chunkLen = buf.getInt(offset)
            val chunkType = buf.getInt(offset + 4)
            offset += 8
            if (offset + chunkLen > bytes.size) break
            if (chunkType == 0x4E4F534A) { // JSON
                jsonText = String(bytes, offset, chunkLen, Charsets.UTF_8)
            } else if (chunkType == 0x004E4942) { // BIN
                binStart = offset
                binLen = chunkLen
            }
            offset += chunkLen
        }
        if (jsonText == null || binStart < 0) return null

        val root = JSONObject(jsonText)
        val bufferViews = root.optJSONArray("bufferViews") ?: return null
        val accessors = root.optJSONArray("accessors") ?: return null
        val meshes = root.optJSONArray("meshes") ?: return null
        val materials = root.optJSONArray("materials")
        val textures = root.optJSONArray("textures")
        val images = root.optJSONArray("images")

        data class RawPrim(
            val positions: FloatArray,
            val normals: FloatArray,
            val uvs: FloatArray,
            val indices: IntArray,
            val matName: String,
            val baseColor: Vec3,
            val roughness: Float,
            val metalness: Float,
            val texId: Int
        )

        val collected = ArrayList<RawPrim>()
        var minX = Float.POSITIVE_INFINITY; var maxX = Float.NEGATIVE_INFINITY
        var minY = Float.POSITIVE_INFINITY; var maxY = Float.NEGATIVE_INFINITY
        var minZ = Float.POSITIVE_INFINITY; var maxZ = Float.NEGATIVE_INFINITY

        val nodes = root.optJSONArray("nodes")
        val nodeTransforms = buildNodeWorldMatrices(nodes)

        // Map meshIndex -> node world matrix (first match)
        val meshMatrix = HashMap<Int, FloatArray>()
        if (nodes != null) {
            for (i in 0 until nodes.length()) {
                val n = nodes.getJSONObject(i)
                val mi = n.optInt("mesh", -1)
                if (mi >= 0 && !meshMatrix.containsKey(mi)) {
                    meshMatrix[mi] = nodeTransforms[i]
                }
            }
        }

        val texCache = HashMap<Int, Int>()
        fun loadTex(texIdx: Int): Int {
            if (texIdx < 0 || textures == null || images == null) return 0
            texCache[texIdx]?.let { return it }
            val tObj = textures.optJSONObject(texIdx) ?: return 0
            val imgIdx = tObj.optInt("source", -1)
            if (imgIdx < 0) return 0
            val imgObj = images.optJSONObject(imgIdx) ?: return 0
            val bvIdx = imgObj.optInt("bufferView", -1)
            if (bvIdx < 0) return 0
            val bv = bufferViews.getJSONObject(bvIdx)
            val bvOff = binStart + bv.optInt("byteOffset", 0)
            val bvLen = bv.getInt("byteLength")
            if (bvOff + bvLen > binStart + binLen) return 0
            val bmp = BitmapFactory.decodeByteArray(bytes, bvOff, bvLen) ?: return 0
            val id = ProceduralTextures.uploadBitmap(bmp)
            texCache[texIdx] = id
            return id
        }

        for (mi in 0 until meshes.length()) {
            val meshObj = meshes.getJSONObject(mi)
            val prims = meshObj.optJSONArray("primitives") ?: continue
            val mMat = meshMatrix[mi] ?: Math3D.identity()

            for (pi in 0 until prims.length()) {
                val prim = prims.getJSONObject(pi)
                val attrs = prim.optJSONObject("attributes") ?: continue
                val posAccIdx = attrs.optInt("POSITION", -1)
                if (posAccIdx < 0) continue

                val posRaw = readFloatAccessor(buf, binStart, bufferViews, accessors, posAccIdx, 3) ?: continue
                val normAccIdx = attrs.optInt("NORMAL", -1)
                val normRaw = if (normAccIdx >= 0) readFloatAccessor(buf, binStart, bufferViews, accessors, normAccIdx, 3) else null
                val uvAccIdx = attrs.optInt("TEXCOORD_0", -1)
                val uvRaw = if (uvAccIdx >= 0) readFloatAccessor(buf, binStart, bufferViews, accessors, uvAccIdx, 2) else null

                val vertCount = posRaw.size / 3
                val positions = FloatArray(vertCount * 3)
                val normals = FloatArray(vertCount * 3)
                val uvs = FloatArray(vertCount * 2)

                for (v in 0 until vertCount) {
                    val px = posRaw[v * 3]; val py = posRaw[v * 3 + 1]; val pz = posRaw[v * 3 + 2]
                    val wx = mMat[0] * px + mMat[4] * py + mMat[8] * pz + mMat[12]
                    val wy = mMat[1] * px + mMat[5] * py + mMat[9] * pz + mMat[13]
                    val wz = mMat[2] * px + mMat[6] * py + mMat[10] * pz + mMat[14]
                    positions[v * 3] = wx; positions[v * 3 + 1] = wy; positions[v * 3 + 2] = wz
                    if (wx < minX) minX = wx; if (wx > maxX) maxX = wx
                    if (wy < minY) minY = wy; if (wy > maxY) maxY = wy
                    if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz

                    if (normRaw != null) {
                        val nx = normRaw[v * 3]; val ny = normRaw[v * 3 + 1]; val nz = normRaw[v * 3 + 2]
                        val rx = mMat[0] * nx + mMat[4] * ny + mMat[8] * nz
                        val ry = mMat[1] * nx + mMat[5] * ny + mMat[9] * nz
                        val rz = mMat[2] * nx + mMat[6] * ny + mMat[10] * nz
                        val len = sqrt(rx * rx + ry * ry + rz * rz).coerceAtLeast(1e-5f)
                        normals[v * 3] = rx / len; normals[v * 3 + 1] = ry / len; normals[v * 3 + 2] = rz / len
                    } else {
                        normals[v * 3 + 1] = 1f
                    }
                    if (uvRaw != null) {
                        uvs[v * 2] = uvRaw[v * 2]; uvs[v * 2 + 1] = uvRaw[v * 2 + 1]
                    }
                }

                val idxAcc = prim.optInt("indices", -1)
                val indices = if (idxAcc >= 0) {
                    readIndexAccessor(buf, binStart, bufferViews, accessors, idxAcc) ?: IntArray(vertCount) { it }
                } else {
                    IntArray(vertCount) { it }
                }

                var matName = ""
                var baseCol = Vec3(0.88f, 0.84f, 0.78f)
                var rough = 0.72f
                var metal = 0.06f
                var texId = 0
                val matIdx = prim.optInt("material", -1)
                if (matIdx >= 0 && materials != null && matIdx < materials.length()) {
                    val mObj = materials.getJSONObject(matIdx)
                    matName = mObj.optString("name", "").lowercase()
                    val pbr = mObj.optJSONObject("pbrMetallicRoughness")
                    if (pbr != null) {
                        val cf = pbr.optJSONArray("baseColorFactor")
                        if (cf != null && cf.length() >= 3) {
                            baseCol = Vec3(cf.getDouble(0).toFloat(), cf.getDouble(1).toFloat(), cf.getDouble(2).toFloat())
                        }
                        rough = pbr.optDouble("roughnessFactor", 0.72).toFloat()
                        metal = pbr.optDouble("metallicFactor", 0.06).toFloat()
                        val bt = pbr.optJSONObject("baseColorTexture")
                        if (bt != null) {
                            texId = loadTex(bt.optInt("index", -1))
                        }
                    }
                }

                collected.add(RawPrim(positions, normals, uvs, indices, matName, baseCol, rough, metal, texId))
            }
        }

        if (collected.isEmpty()) return null

        val spanX = maxX - minX
        val spanY = maxY - minY
        val spanZ = maxZ - minZ
        val maxSpan = max(spanX, max(spanY, spanZ)).coerceAtLeast(1e-3f)
        val scale = 54f / maxSpan
        // If X-span > Z-span, rotate 90 deg around Y so the vessel's long axis points forward (+Z)
        val rotateYaw90 = spanX > spanZ * 1.15f

        val cx = (minX + maxX) * 0.5f
        val cy = minY + spanY * 0.22f
        val cz = (minZ + maxZ) * 0.5f

        val subMeshes = ArrayList<ShipSubMesh>(collected.size)
        for ((pIdx, prim) in collected.withIndex()) {
            // Heuristic sail & flag classification matching the web engine
            val nameIsFlag = prim.matName.contains("flag") || prim.matName.contains("pennant")
            val nameIsSail = prim.matName.contains("sail") || prim.matName.contains("cloth") ||
                prim.matName.contains("canvas") || prim.matName.contains("парус")

            var pMinY = Float.POSITIVE_INFINITY; var pMaxY = Float.NEGATIVE_INFINITY
            var pMinX = Float.POSITIVE_INFINITY; var pMaxX = Float.NEGATIVE_INFINITY
            var pMinZ = Float.POSITIVE_INFINITY; var pMaxZ = Float.NEGATIVE_INFINITY
            val vCount = prim.positions.size / 3
            val xf = FloatArray(vCount * 3)
            val xn = FloatArray(vCount * 3)

            for (v in 0 until vCount) {
                var px = (prim.positions[v * 3] - cx) * scale
                val py = (prim.positions[v * 3 + 1] - cy) * scale
                var pz = (prim.positions[v * 3 + 2] - cz) * scale
                var nx = prim.normals[v * 3]
                val ny = prim.normals[v * 3 + 1]
                var nz = prim.normals[v * 3 + 2]

                if (rotateYaw90) {
                    val tx = px; px = -pz; pz = tx
                    val tnx = nx; nx = -nz; nz = tnx
                }
                xf[v * 3] = px; xf[v * 3 + 1] = py; xf[v * 3 + 2] = pz
                xn[v * 3] = nx; xn[v * 3 + 1] = ny; xn[v * 3 + 2] = nz
                pMinX = min(pMinX, px); pMaxX = max(pMaxX, px)
                pMinY = min(pMinY, py); pMaxY = max(pMaxY, py)
                pMinZ = min(pMinZ, pz); pMaxZ = max(pMaxZ, pz)
            }

            val boxH = pMaxY - pMinY
            val boxW = max(pMaxX - pMinX, pMaxZ - pMinZ)
            val isElevated = pMinY > 2.0f && boxH > 3.0f
            val isThinSheet = min(pMaxX - pMinX, pMaxZ - pMinZ) < max(boxH, 1f) * 0.48f
            val brightness = (prim.baseColor.x + prim.baseColor.y + prim.baseColor.z) / 3f
            val isSail = !nameIsFlag && (nameIsSail || (isElevated && isThinSheet && brightness > 0.45f))
            val partKind = when {
                nameIsFlag -> 2
                isSail -> 1
                else -> 0
            }

            val packed = FloatArray(vCount * 10)
            for (v in 0 until vCount) {
                val py = xf[v * 3 + 1]
                val normY = ((py - pMinY) / max(boxH, 0.1f)).coerceIn(0f, 1f)
                val pinWeight = if (partKind == 1) sin(normY * PI.toFloat()) * 1.85f else if (partKind == 2) 1f else 0f
                val base = v * 10
                packed[base] = xf[v * 3]; packed[base + 1] = py; packed[base + 2] = xf[v * 3 + 2]
                packed[base + 3] = xn[v * 3]; packed[base + 4] = xn[v * 3 + 1]; packed[base + 5] = xn[v * 3 + 2]
                packed[base + 6] = prim.uvs[v * 2]; packed[base + 7] = prim.uvs[v * 2 + 1]
                packed[base + 8] = pinWeight; packed[base + 9] = pIdx * 1.4f
            }

            val vb = ByteBuffer.allocateDirect(packed.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
                put(packed); flip()
            }
            val ib = ByteBuffer.allocateDirect(prim.indices.size * 4).order(ByteOrder.nativeOrder()).asIntBuffer().apply {
                put(prim.indices); flip()
            }
            val vaos = IntArray(1); val bufs = IntArray(2)
            GLES30.glGenVertexArrays(1, vaos, 0)
            GLES30.glGenBuffers(2, bufs, 0)
            GLES30.glBindVertexArray(vaos[0])
            GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, bufs[0])
            GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, packed.size * 4, vb, GLES30.GL_STATIC_DRAW)
            GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, bufs[1])
            GLES30.glBufferData(GLES30.GL_ELEMENT_ARRAY_BUFFER, prim.indices.size * 4, ib, GLES30.GL_STATIC_DRAW)
            val stride = 10 * 4
            GLES30.glEnableVertexAttribArray(0); GLES30.glVertexAttribPointer(0, 3, GLES30.GL_FLOAT, false, stride, 0)
            GLES30.glEnableVertexAttribArray(1); GLES30.glVertexAttribPointer(1, 3, GLES30.GL_FLOAT, false, stride, 12)
            GLES30.glEnableVertexAttribArray(2); GLES30.glVertexAttribPointer(2, 2, GLES30.GL_FLOAT, false, stride, 24)
            GLES30.glEnableVertexAttribArray(3); GLES30.glVertexAttribPointer(3, 2, GLES30.GL_FLOAT, false, stride, 32)
            GLES30.glBindVertexArray(0)

            subMeshes.add(
                ShipSubMesh(
                    vao = vaos[0],
                    vbo = bufs[0],
                    ibo = bufs[1],
                    indexCount = prim.indices.size,
                    partKind = partKind,
                    baseColor = prim.baseColor,
                    roughness = prim.roughness,
                    metalness = prim.metalness,
                    emissiveGlow = 0f,
                    isSail = isSail || nameIsFlag,
                    texKind = if (isSail) ShipTexKind.SAIL else ShipTexKind.WHITE,
                    customTexId = prim.texId
                )
            )
        }

        return ShipModel(subMeshes, ShipMeshBuilder.buildCarrierCloud(scaleWidth = 1.05f))
    }

    private fun buildNodeWorldMatrices(nodes: JSONArray?): Array<FloatArray> {
        if (nodes == null || nodes.length() == 0) return emptyArray()
        val count = nodes.length()
        val local = Array(count) { i ->
            val n = nodes.getJSONObject(i)
            val m = Math3D.identity()
            val matArr = n.optJSONArray("matrix")
            if (matArr != null && matArr.length() == 16) {
                for (k in 0..15) m[k] = matArr.getDouble(k).toFloat()
            } else {
                val t = n.optJSONArray("translation")
                if (t != null && t.length() >= 3) {
                    android.opengl.Matrix.translateM(m, 0, t.getDouble(0).toFloat(), t.getDouble(1).toFloat(), t.getDouble(2).toFloat())
                }
                val r = n.optJSONArray("rotation")
                if (r != null && r.length() >= 4) {
                    val qx = r.getDouble(0).toFloat(); val qy = r.getDouble(1).toFloat()
                    val qz = r.getDouble(2).toFloat(); val qw = r.getDouble(3).toFloat()
                    val rm = quatToMat4(qx, qy, qz, qw)
                    val tmp = Math3D.multiply(m, rm)
                    System.arraycopy(tmp, 0, m, 0, 16)
                }
                val s = n.optJSONArray("scale")
                if (s != null && s.length() >= 3) {
                    android.opengl.Matrix.scaleM(m, 0, s.getDouble(0).toFloat(), s.getDouble(1).toFloat(), s.getDouble(2).toFloat())
                }
            }
            m
        }
        val parent = IntArray(count) { -1 }
        for (i in 0 until count) {
            val ch = nodes.getJSONObject(i).optJSONArray("children") ?: continue
            for (k in 0 until ch.length()) {
                val ci = ch.getInt(k)
                if (ci in 0 until count) parent[ci] = i
            }
        }
        val world = Array<FloatArray?>(count) { null }
        fun resolve(idx: Int): FloatArray {
            world[idx]?.let { return it }
            val p = parent[idx]
            val res = if (p < 0) local[idx] else Math3D.multiply(resolve(p), local[idx])
            world[idx] = res
            return res
        }
        return Array(count) { resolve(it) }
    }

    private fun quatToMat4(x: Float, y: Float, z: Float, w: Float): FloatArray {
        val m = Math3D.identity()
        val xx = x * x; val yy = y * y; val zz = z * z
        val xy = x * y; val xz = x * z; val yz = y * z
        val wx = w * x; val wy = w * y; val wz = w * z
        m[0] = 1f - 2f * (yy + zz); m[1] = 2f * (xy + wz); m[2] = 2f * (xz - wy)
        m[4] = 2f * (xy - wz); m[5] = 1f - 2f * (xx + zz); m[6] = 2f * (yz + wx)
        m[8] = 2f * (xz + wy); m[9] = 2f * (yz - wx); m[10] = 1f - 2f * (xx + yy)
        return m
    }

    private fun readFloatAccessor(
        buf: ByteBuffer, binStart: Int, bufferViews: JSONArray, accessors: JSONArray, accIdx: Int, comps: Int
    ): FloatArray? {
        val acc = accessors.optJSONObject(accIdx) ?: return null
        val bvIdx = acc.optInt("bufferView", -1)
        if (bvIdx < 0) return null
        val bv = bufferViews.getJSONObject(bvIdx)
        val count = acc.getInt("count")
        val stride = max(bv.optInt("byteStride", 0), comps * 4)
        val start = binStart + bv.optInt("byteOffset", 0) + acc.optInt("byteOffset", 0)
        val out = FloatArray(count * comps)
        for (i in 0 until count) {
            val p = start + i * stride
            for (c in 0 until comps) out[i * comps + c] = buf.getFloat(p + c * 4)
        }
        return out
    }

    private fun readIndexAccessor(
        buf: ByteBuffer, binStart: Int, bufferViews: JSONArray, accessors: JSONArray, accIdx: Int
    ): IntArray? {
        val acc = accessors.optJSONObject(accIdx) ?: return null
        val bvIdx = acc.optInt("bufferView", -1)
        if (bvIdx < 0) return null
        val bv = bufferViews.getJSONObject(bvIdx)
        val count = acc.getInt("count")
        val compType = acc.getInt("componentType")
        val start = binStart + bv.optInt("byteOffset", 0) + acc.optInt("byteOffset", 0)
        val out = IntArray(count)
        when (compType) {
            5121 -> for (i in 0 until count) out[i] = buf.get(start + i).toInt() and 0xFF
            5123 -> for (i in 0 until count) out[i] = buf.getShort(start + i * 2).toInt() and 0xFFFF
            5125 -> for (i in 0 until count) out[i] = buf.getInt(start + i * 4)
            else -> return null
        }
        return out
    }
}
