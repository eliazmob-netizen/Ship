package com.aetheris.wallpaper.engine

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import android.opengl.GLES30
import android.opengl.GLUtils
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

enum class ShipTexKind {
    WHITE, WOOD, DECK, SAIL, GALLEON_SAIL, FLAG, CABIN_WINDOW
}

class ProceduralTextures {
    var baseNoiseTex = 0; private set
    var detailNoiseTex = 0; private set
    var weatherMapTex = 0; private set
    var blueNoiseTex = 0; private set
    var moonTex = 0; private set

    private val shipTextures = mutableMapOf<ShipTexKind, Int>()

    fun initAll() {
        baseNoiseTex = createBaseNoise3D(64)
        detailNoiseTex = createDetailNoise3D(32)
        weatherMapTex = createWeatherMap2D(256)
        blueNoiseTex = createBlueNoise2D(64)
        moonTex = createMoonTexture2D(256)

        shipTextures[ShipTexKind.WHITE] = uploadSolidWhite()
        shipTextures[ShipTexKind.WOOD] = createWoodTexture(256)
        shipTextures[ShipTexKind.DECK] = createDeckTexture(256)
        shipTextures[ShipTexKind.SAIL] = createSailTexture(256, withCrest = false)
        shipTextures[ShipTexKind.GALLEON_SAIL] = createSailTexture(256, withCrest = true)
        shipTextures[ShipTexKind.FLAG] = createFlagTexture(256)
        shipTextures[ShipTexKind.CABIN_WINDOW] = createCabinWindowTexture(256, 128)
    }

    fun getShipTexture(kind: ShipTexKind): Int = shipTextures[kind] ?: shipTextures[ShipTexKind.WHITE] ?: 0

    fun release() {
        val ids = intArrayOf(baseNoiseTex, detailNoiseTex, weatherMapTex, blueNoiseTex, moonTex) +
            shipTextures.values.toIntArray()
        GLES30.glDeleteTextures(ids.size, ids, 0)
        shipTextures.clear()
    }

    private fun hashInt(ix: Int, iy: Int, iz: Int, period: Int, seed: Int): Float {
        val x = ((ix % period) + period) % period
        val y = ((iy % period) + period) % period
        val z = ((iz % period) + period) % period
        var h = x * 374761393 + y * 668265263 + z * 2147483647 + seed * 1597334677
        h = (h xor (h ushr 13)) * 1274126177
        return ((h xor (h ushr 16)) and 0x7FFFFFFF) / 2147483647f
    }

    private fun hash2(ix: Int, iy: Int, period: Int, seed: Int): Float {
        val x = ((ix % period) + period) % period
        val y = ((iy % period) + period) % period
        var h = x * 374761393 + y * 668265263 + seed * 1597334677
        h = (h xor (h ushr 13)) * 1274126177
        return ((h xor (h ushr 16)) and 0x7FFFFFFF) / 2147483647f
    }

    private fun fade(t: Float): Float = t * t * t * (t * (t * 6f - 15f) + 10f)

    private fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t

    private fun remap(val0: Float, minOld: Float, maxOld: Float, minNew: Float, maxNew: Float): Float =
        minNew + ((val0 - minOld) / (maxOld - minOld)) * (maxNew - minNew)

    private fun valueNoise2D(x: Float, y: Float, period: Int, seed: Int): Float {
        val fx = x * period
        val fy = y * period
        val ix = floor(fx).toInt()
        val iy = floor(fy).toInt()
        val u = fade(fx - ix)
        val v = fade(fy - iy)

        val a = hash2(ix, iy, period, seed)
        val b = hash2(ix + 1, iy, period, seed)
        val c = hash2(ix, iy + 1, period, seed)
        val d = hash2(ix + 1, iy + 1, period, seed)

        return lerp(lerp(a, b, u), lerp(c, d, u), v)
    }

    private fun valueNoise3D(x: Float, y: Float, z: Float, period: Int, seed: Int): Float {
        val fx = x * period
        val fy = y * period
        val fz = z * period
        val ix = floor(fx).toInt()
        val iy = floor(fy).toInt()
        val iz = floor(fz).toInt()
        val u = fade(fx - ix)
        val v = fade(fy - iy)
        val w = fade(fz - iz)

        val c000 = hashInt(ix, iy, iz, period, seed)
        val c100 = hashInt(ix + 1, iy, iz, period, seed)
        val c010 = hashInt(ix, iy + 1, iz, period, seed)
        val c110 = hashInt(ix + 1, iy + 1, iz, period, seed)
        val c001 = hashInt(ix, iy, iz + 1, period, seed)
        val c101 = hashInt(ix + 1, iy, iz + 1, period, seed)
        val c011 = hashInt(ix, iy + 1, iz + 1, period, seed)
        val c111 = hashInt(ix + 1, iy + 1, iz + 1, period, seed)

        return lerp(
            lerp(lerp(c000, c100, u), lerp(c010, c110, u), v),
            lerp(lerp(c001, c101, u), lerp(c011, c111, u), v),
            w
        )
    }

    private fun buildWorleyPoints3D(period: Int, seed: Int): FloatArray {
        val count = period * period * period
        val pts = FloatArray(count * 3)
        var s = seed
        fun nextRand(): Float {
            s = s * 1664525 + 1013904223
            return ((s ushr 1) and 0x7FFFFFFF) / 2147483647f
        }
        for (i in 0 until count) {
            pts[i * 3 + 0] = nextRand()
            pts[i * 3 + 1] = nextRand()
            pts[i * 3 + 2] = nextRand()
        }
        return pts
    }

    private fun worley3DFast(x: Float, y: Float, z: Float, period: Int, pts: FloatArray): Float {
        val gx = x * period
        val gy = y * period
        val gz = z * period
        val ix = floor(gx).toInt()
        val iy = floor(gy).toInt()
        val iz = floor(gz).toInt()
        val fx = gx - ix
        val fy = gy - iy
        val fz = gz - iz

        var minDistSq = 10f
        for (dz in -1..1) {
            val cz = (((iz + dz) % period) + period) % period
            val zBase = cz * period * period
            for (dy in -1..1) {
                val cy = (((iy + dy) % period) + period) % period
                val yBase = zBase + cy * period
                for (dx in -1..1) {
                    val cx = (((ix + dx) % period) + period) % period
                    val idx = (yBase + cx) * 3
                    val px = dx + pts[idx] - fx
                    val py = dy + pts[idx + 1] - fy
                    val pz = dz + pts[idx + 2] - fz
                    val d2 = px * px + py * py + pz * pz
                    if (d2 < minDistSq) minDistSq = d2
                }
            }
        }
        return (1f - sqrt(minDistSq)).coerceAtLeast(0f)
    }

    private fun createBaseNoise3D(size: Int): Int {
        val data = ByteBuffer.allocateDirect(size * size * size * 4)
        val inv = 1f / size
        val w4 = buildWorleyPoints3D(4, 101)
        val w8 = buildWorleyPoints3D(8, 202)
        val w16 = buildWorleyPoints3D(16, 404)
        val w24 = buildWorleyPoints3D(24, 505)

        for (z in 0 until size) {
            val fz = z * inv
            for (y in 0 until size) {
                val fy = y * inv
                for (x in 0 until size) {
                    val fx = x * inv
                    val pFbm = (0.52f * valueNoise3D(fx, fy, fz, 4, 11) +
                        0.26f * valueNoise3D(fx, fy, fz, 8, 23) +
                        0.14f * valueNoise3D(fx, fy, fz, 16, 37) +
                        0.08f * valueNoise3D(fx, fy, fz, 32, 53)).coerceIn(0f, 1f)

                    val c4 = worley3DFast(fx, fy, fz, 4, w4)
                    val c8 = worley3DFast(fx, fy, fz, 8, w8)
                    val c16 = worley3DFast(fx, fy, fz, 16, w16)
                    val c24 = worley3DFast(fx, fy, fz, 24, w24)

                    val worleyLow = (0.625f * c4 + 0.25f * c8 + 0.125f * c16).coerceIn(0f, 1f)
                    val worleyMid = (0.625f * c8 + 0.25f * c16 + 0.125f * c24).coerceIn(0f, 1f)
                    val perlinWorley = remap(pFbm, (1f - worleyLow) * 0.55f, 1f, 0f, 1f).coerceIn(0f, 1f)

                    data.put((perlinWorley * 255f).roundToInt().toByte())
                    data.put((worleyLow * 255f).roundToInt().toByte())
                    data.put((worleyMid * 255f).roundToInt().toByte())
                    data.put((pFbm * 255f).roundToInt().toByte())
                }
            }
        }
        data.flip()

        val tex = IntArray(1)
        GLES30.glGenTextures(1, tex, 0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_3D, tex[0])
        GLES30.glTexImage3D(
            GLES30.GL_TEXTURE_3D, 0, GLES30.GL_RGBA8,
            size, size, size, 0,
            GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, data
        )
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_3D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_3D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_3D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_REPEAT)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_3D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_REPEAT)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_3D, GLES30.GL_TEXTURE_WRAP_R, GLES30.GL_REPEAT)
        return tex[0]
    }

    private fun createDetailNoise3D(size: Int): Int {
        val data = ByteBuffer.allocateDirect(size * size * size * 4)
        val inv = 1f / size
        val w4 = buildWorleyPoints3D(4, 707)
        val w8 = buildWorleyPoints3D(8, 808)
        val w16 = buildWorleyPoints3D(16, 909)

        for (z in 0 until size) {
            val fz = z * inv
            for (y in 0 until size) {
                val fy = y * inv
                for (x in 0 until size) {
                    val fx = x * inv
                    val d1 = worley3DFast(fx, fy, fz, 4, w4)
                    val d2 = worley3DFast(fx, fy, fz, 8, w8)
                    val d3 = worley3DFast(fx, fy, fz, 16, w16)
                    val pDetail = (0.65f * valueNoise3D(fx, fy, fz, 6, 601) +
                        0.35f * valueNoise3D(fx, fy, fz, 12, 701)).coerceIn(0f, 1f)
                    data.put((d1 * 255f).roundToInt().toByte())
                    data.put((d2 * 255f).roundToInt().toByte())
                    data.put((d3 * 255f).roundToInt().toByte())
                    data.put((pDetail * 255f).roundToInt().toByte())
                }
            }
        }
        data.flip()

        val tex = IntArray(1)
        GLES30.glGenTextures(1, tex, 0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_3D, tex[0])
        GLES30.glTexImage3D(
            GLES30.GL_TEXTURE_3D, 0, GLES30.GL_RGBA8,
            size, size, size, 0,
            GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, data
        )
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_3D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_3D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_3D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_REPEAT)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_3D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_REPEAT)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_3D, GLES30.GL_TEXTURE_WRAP_R, GLES30.GL_REPEAT)
        return tex[0]
    }

    private fun createWeatherMap2D(size: Int): Int {
        val data = ByteBuffer.allocateDirect(size * size * 4)
        val inv = 1f / size
        for (y in 0 until size) {
            val ny = y * inv
            for (x in 0 until size) {
                val nx = x * inv

                // Multi-scale domain warp creates sweeping cloud streets & organic curved fronts
                val wx = nx +
                    0.11f * (valueNoise2D(nx, ny, 2, 17) - 0.5f) +
                    0.045f * (valueNoise2D(nx, ny, 5, 31) - 0.5f)
                val wy = ny +
                    0.11f * (valueNoise2D(nx, ny, 2, 47) - 0.5f) +
                    0.045f * (valueNoise2D(nx, ny, 5, 61) - 0.5f)

                val sx = wx + wy
                val sy = wy - wx

                val covRaw = 0.46f * valueNoise2D(sx, sy, 3, 101) +
                    0.28f * valueNoise2D(wx, wy, 7, 131) +
                    0.16f * valueNoise2D(wx, wy, 14, 163) +
                    0.10f * valueNoise2D(wx, wy, 28, 197)
                val coverage = remap(covRaw, 0.22f, 0.78f, 0f, 1f).coerceIn(0f, 1f)

                val typeRaw = 0.46f * valueNoise2D(wx + 0.37f, wy + 0.19f, 3, 211) +
                    0.34f * valueNoise2D(wx + 0.37f, wy + 0.19f, 8, 241) +
                    0.20f * valueNoise2D(wx + 0.37f, wy + 0.19f, 17, 271)
                val typeNorm = remap(typeRaw, 0.25f, 0.74f, 0f, 1f).coerceIn(0f, 1f)
                val cloudType = (typeNorm * typeNorm * (3f - 2f * typeNorm)).coerceIn(0f, 1f)

                val spread = (0.60f * valueNoise2D(sx, sy, 4, 313) +
                    0.40f * valueNoise2D(wx, wy, 10, 353)).coerceIn(0f, 1f)

                val cirrus = (0.55f * valueNoise2D(sx, sy, 4, 401) +
                    0.30f * valueNoise2D(sx, sy, 9, 431) +
                    0.15f * valueNoise2D(sx, sy, 18, 461)).coerceIn(0f, 1f)

                data.put((coverage * 255f).roundToInt().toByte())
                data.put((cloudType * 255f).roundToInt().toByte())
                data.put((spread * 255f).roundToInt().toByte())
                data.put((cirrus * 255f).roundToInt().toByte())
            }
        }
        data.flip()

        val tex = IntArray(1)
        GLES30.glGenTextures(1, tex, 0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, tex[0])
        GLES30.glTexImage2D(
            GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA8,
            size, size, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, data
        )
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_REPEAT)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_REPEAT)
        return tex[0]
    }

    private fun createBlueNoise2D(size: Int): Int {
        val n = size * size
        val vals = FloatArray(n) { (it + 0.5f) / n }
        val rng = java.util.Random(42069L)
        // Fisher-Yates shuffle preserves exact uniform [0, 1) distribution
        for (i in n - 1 downTo 1) {
            val j = rng.nextInt(i + 1)
            val tmp = vals[i]; vals[i] = vals[j]; vals[j] = tmp
        }

        // Precompute toroidal 5x5 isotropic weights for fast spatial relaxation (~2ms startup)
        val dx = IntArray(24)
        val dy = IntArray(24)
        val wt = FloatArray(24)
        var k = 0
        for (oy in -2..2) {
            for (ox in -2..2) {
                if (ox == 0 && oy == 0) continue
                dx[k] = ox
                dy[k] = oy
                wt[k] = 1f / (0.65f + (ox * ox + oy * oy).toFloat())
                k++
            }
        }

        fun localCost(idx: Int, value: Float): Float {
            val px = idx % size
            val py = idx / size
            var sum = 0f
            for (t in 0 until 24) {
                val nx = (px + dx[t] + size) % size
                val ny = (py + dy[t] + size) % size
                val diff = kotlin.math.abs(value - vals[ny * size + nx])
                sum += wt[t] / (0.12f + diff)
            }
            return sum
        }

        // Toroidal pairwise energy minimization eliminates all diagonal stripes and 64px tile seams
        for (iter in 0 until 8000) {
            val a = rng.nextInt(n)
            val b = rng.nextInt(n)
            if (a == b) continue
            val va = vals[a]
            val vb = vals[b]
            val before = localCost(a, va) + localCost(b, vb)
            val after = localCost(a, vb) + localCost(b, va)
            if (after < before) {
                vals[a] = vb
                vals[b] = va
            }
        }

        val data = ByteBuffer.allocateDirect(n)
        for (i in 0 until n) {
            data.put((vals[i].coerceIn(0f, 1f) * 255f).roundToInt().toByte())
        }
        data.flip()

        val tex = IntArray(1)
        GLES30.glGenTextures(1, tex, 0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, tex[0])
        GLES30.glTexImage2D(
            GLES30.GL_TEXTURE_2D, 0, GLES30.GL_R8,
            size, size, 0, GLES30.GL_RED, GLES30.GL_UNSIGNED_BYTE, data
        )
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_NEAREST)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_NEAREST)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_REPEAT)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_REPEAT)
        return tex[0]
    }

    private fun createMoonTexture2D(size: Int): Int {
        val data = ByteBuffer.allocateDirect(size * size)
        val inv = 1f / size
        for (y in 0 until size) {
            val ny = y * inv * 2f - 1f
            for (x in 0 until size) {
                val nx = x * inv * 2f - 1f
                val r2 = (nx * nx + ny * ny).coerceAtMost(0.99f)
                val nz = sqrt(1f - r2)
                val maria = valueNoise3D(nx * 0.45f + 0.5f, ny * 0.45f + 0.5f, nz * 0.45f + 0.5f, 4, 701)
                val crater = valueNoise3D(nx * 0.45f + 0.5f, ny * 0.45f + 0.5f, nz * 0.45f + 0.5f, 14, 733)
                val rim = 0.86f + 0.14f * (nx * 0.25f + ny * 0.20f)
                val albedo = ((0.30f + maria * 0.48f + crater * 0.22f) * rim).coerceIn(0.18f, 1.0f)
                data.put((albedo * 255f).toInt().toByte())
            }
        }
        data.flip()

        val tex = IntArray(1)
        GLES30.glGenTextures(1, tex, 0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, tex[0])
        GLES30.glTexImage2D(
            GLES30.GL_TEXTURE_2D, 0, GLES30.GL_R8,
            size, size, 0, GLES30.GL_RED, GLES30.GL_UNSIGNED_BYTE, data
        )
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
        return tex[0]
    }

    private fun uploadSolidWhite(): Int {
        val bmp = Bitmap.createBitmap(4, 4, Bitmap.Config.ARGB_8888)
        bmp.eraseColor(Color.WHITE)
        return uploadBitmap(bmp)
    }

    private fun drawPlankCanvas(
        size: Int,
        rows: Int,
        baseR: Int,
        baseG: Int,
        baseB: Int,
        vertical: Boolean,
        bleached: Boolean
    ): Bitmap {
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(Color.rgb(baseR, baseG, baseB))
        if (vertical) {
            c.save()
            c.translate(size.toFloat(), 0f)
            c.rotate(90f)
        }
        val rowH = size.toFloat() / rows
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        for (r in 0 until rows) {
            val y0 = r * rowH
            val toneShift = sin(r * 2.37f + 0.6f) * 12f + cos(r * 4.7f) * 7f
            val pr = (baseR + toneShift).roundToInt().coerceIn(24, 240)
            val pg = (baseG + toneShift * 0.84f).roundToInt().coerceIn(24, 240)
            val pb = (baseB + toneShift * 0.65f).roundToInt().coerceIn(24, 240)
            p.style = Paint.Style.FILL
            p.color = Color.rgb(pr, pg, pb)
            c.drawRect(0f, y0, size.toFloat(), y0 + rowH, p)

            // Fine wood fiber ripples
            val fibers = 4
            p.style = Paint.Style.STROKE
            p.strokeWidth = 1.1f
            for (g in 0 until fibers) {
                val gy = y0 + (g + 0.5f) * (rowH / fibers)
                p.color = if (g % 2 == 0) {
                    Color.argb(18, 34, 20, 11)
                } else {
                    Color.argb(if (bleached) 18 else 12, 232, 202, 166)
                }
                val path = Path()
                path.moveTo(0f, gy)
                var x = 24f
                while (x <= size) {
                    path.lineTo(x, gy + sin(x * 0.04f + r * 2.1f + g) * 1.1f)
                    x += 24f
                }
                c.drawPath(path, p)
            }

            // Subtle tarred plank seam & butt joint
            p.style = Paint.Style.FILL
            p.color = Color.argb(if (bleached) 125 else 115, 24, 15, 9)
            c.drawRect(0f, y0, size.toFloat(), y0 + 1.4f, p)
            val buttX = ((r * 113 + 48) % (size - 40)) + 20f
            c.drawRect(buttX, y0, buttX + 1.3f, y0 + rowH, p)
        }
        if (vertical) c.restore()
        return bmp
    }

    private fun createWoodTexture(size: Int): Int =
        uploadBitmap(drawPlankCanvas(size, rows = 10, baseR = 166, baseG = 128, baseB = 96, vertical = false, bleached = false))

    private fun createDeckTexture(size: Int): Int =
        uploadBitmap(drawPlankCanvas(size, rows = 14, baseR = 184, baseG = 152, baseB = 114, vertical = true, bleached = true))

    private fun createSailTexture(size: Int, withCrest: Boolean): Int {
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        p.shader = LinearGradient(
            0f, 0f, 0f, size.toFloat(),
            intArrayOf(Color.rgb(238, 224, 198), Color.rgb(248, 240, 226), Color.rgb(224, 202, 168)),
            floatArrayOf(0f, 0.48f, 1f),
            Shader.TileMode.CLAMP
        )
        c.drawRect(0f, 0f, size.toFloat(), size.toFloat(), p)
        p.shader = null

        // Subtle linen weave
        p.color = Color.argb(12, 128, 104, 72)
        for (i in 0 until size step 3) {
            c.drawRect(i.toFloat(), 0f, i + 1f, size.toFloat(), p)
            c.drawRect(0f, i.toFloat(), size.toFloat(), i + 1f, p)
        }

        // 7 Vertical stitched cloth panels
        for (panel in 1 until 7) {
            val px = panel * size / 7f
            p.color = Color.argb(58, 92, 72, 48)
            c.drawRect(px - 1f, 0f, px + 0.8f, size.toFloat(), p)
            p.color = Color.argb(75, 255, 250, 240)
            c.drawRect(px + 1f, 0f, px + 2f, size.toFloat(), p)
        }

        // Reefing bands & points
        for (frac in floatArrayOf(0.24f, 0.51f, 0.76f)) {
            val ry = size * frac
            p.color = Color.argb(50, 112, 88, 60)
            c.drawRect(0f, ry - 2f, size.toFloat(), ry + 2f, p)
            p.color = Color.argb(120, 68, 50, 34)
            var tx = 18f
            while (tx < size) {
                c.drawRect(tx, ry, tx + 1.4f, ry + 7f, p)
                tx += 36f
            }
        }

        if (withCrest) {
            val mid = size * 0.5f
            c.save()
            c.translate(mid, size * 0.48f)
            p.style = Paint.Style.STROKE
            p.strokeWidth = 3f
            p.color = Color.argb(165, 148, 36, 32)
            c.drawCircle(0f, 0f, size * 0.145f, p)

            p.style = Paint.Style.FILL
            p.color = Color.argb(150, 148, 36, 32)
            for (a in 0 until 8) {
                c.save()
                c.rotate(a * 45f)
                val tip = if (a % 2 == 0) -size * 0.18f else -size * 0.135f
                val path = Path().apply {
                    moveTo(0f, tip)
                    lineTo(size * 0.022f, -size * 0.035f)
                    lineTo(0f, -size * 0.048f)
                    lineTo(-size * 0.022f, -size * 0.035f)
                    close()
                }
                c.drawPath(path, p)
                c.restore()
            }
            p.color = Color.argb(170, 198, 134, 42)
            c.drawCircle(0f, 0f, size * 0.048f, p)
            c.restore()
        }

        // Bolt-rope border
        p.style = Paint.Style.STROKE
        p.strokeWidth = 5f
        p.color = Color.argb(115, 104, 78, 48)
        c.drawRect(2.5f, 2.5f, size - 2.5f, size - 2.5f, p)

        return uploadBitmap(bmp)
    }

    private fun createFlagTexture(size: Int): Int {
        val bmp = Bitmap.createBitmap(size, size / 2, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val h = bmp.height.toFloat()
        val w = bmp.width.toFloat()
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        p.shader = LinearGradient(
            0f, 0f, w, 0f,
            Color.rgb(142, 27, 27), Color.rgb(198, 54, 40),
            Shader.TileMode.CLAMP
        )
        c.drawRect(0f, 0f, w, h, p)
        p.shader = null
        p.color = Color.rgb(232, 186, 76)
        c.drawRect(0f, h * 0.39f, w, h * 0.61f, p)
        p.style = Paint.Style.STROKE
        p.strokeWidth = 4f
        p.color = Color.argb(200, 245, 205, 110)
        c.drawRect(2f, 2f, w - 2f, h - 2f, p)
        return uploadBitmap(bmp)
    }

    private fun createCabinWindowTexture(w: Int, h: Int): Int {
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        p.shader = RadialGradient(
            w * 0.5f, h * 0.5f, w * 0.56f,
            intArrayOf(Color.rgb(255, 235, 163), Color.rgb(255, 183, 74), Color.rgb(196, 106, 22)),
            floatArrayOf(0f, 0.55f, 1f),
            Shader.TileMode.CLAMP
        )
        c.drawRect(0f, 0f, w.toFloat(), h.toFloat(), p)
        p.shader = null
        p.style = Paint.Style.STROKE
        p.color = Color.rgb(36, 20, 11)
        p.strokeWidth = 6f
        c.drawRect(3f, 3f, w - 3f, h - 3f, p)
        var x = 42f
        while (x < w - 16) {
            c.drawLine(x, 0f, x, h.toFloat(), p)
            x += 42f
        }
        p.strokeWidth = 4f
        c.drawLine(0f, h * 0.5f, w.toFloat(), h * 0.5f, p)
        return uploadBitmap(bmp)
    }

    companion object {
        fun uploadBitmap(bmp: Bitmap): Int {
            val tex = IntArray(1)
            GLES30.glGenTextures(1, tex, 0)
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, tex[0])
            GLUtils.texImage2D(GLES30.GL_TEXTURE_2D, 0, bmp, 0)
            GLES30.glGenerateMipmap(GLES30.GL_TEXTURE_2D)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR_MIPMAP_LINEAR)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_REPEAT)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_REPEAT)
            bmp.recycle()
            return tex[0]
        }
    }
}
