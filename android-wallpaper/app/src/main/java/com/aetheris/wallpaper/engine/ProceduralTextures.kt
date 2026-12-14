package com.aetheris.wallpaper.engine

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.opengl.GLES30
import android.opengl.GLUtils
import java.nio.ByteBuffer
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

enum class ShipTexKind {
    WHITE, WOOD, DECK, SAIL, GALLEON_SAIL, FLAG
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
    }

    fun getShipTexture(kind: ShipTexKind): Int = shipTextures[kind] ?: shipTextures[ShipTexKind.WHITE] ?: 0

    fun release() {
        val ids = intArrayOf(baseNoiseTex, detailNoiseTex, weatherMapTex, blueNoiseTex, moonTex) +
            shipTextures.values.toIntArray()
        GLES30.glDeleteTextures(ids.size, ids, 0)
        shipTextures.clear()
    }

    // Tileable hash-based 3D Worley + value noise
    private fun hash3(ix: Int, iy: Int, iz: Int, period: Int, seed: Int): Float {
        val x = ((ix % period) + period) % period
        val y = ((iy % period) + period) % period
        val z = ((iz % period) + period) % period
        var n = x * 374761393 + y * 668265263 + z * 2147483647 + seed * 1597334677
        n = (n xor (n ushr 13)) * 1274126177
        return ((n xor (n ushr 16)) and 0x7FFFFFFF) / 2147483647f
    }

    private fun worley3D(x: Float, y: Float, z: Float, cells: Int, seed: Int): Float {
        val gx = x * cells
        val gy = y * cells
        val gz = z * cells
        val ix = floor(gx).toInt()
        val iy = floor(gy).toInt()
        val iz = floor(gz).toInt()
        var minDist = 99f
        for (dz in -1..1) {
            for (dy in -1..1) {
                for (dx in -1..1) {
                    val cx = ix + dx
                    val cy = iy + dy
                    val cz = iz + dz
                    val px = cx + hash3(cx, cy, cz, cells, seed)
                    val py = cy + hash3(cx, cy, cz, cells, seed + 17)
                    val pz = cz + hash3(cx, cy, cz, cells, seed + 53)
                    val ddx = gx - px
                    val ddy = gy - py
                    val ddz = gz - pz
                    val d = ddx * ddx + ddy * ddy + ddz * ddz
                    if (d < minDist) minDist = d
                }
            }
        }
        return (1f - sqrt(minDist).coerceIn(0f, 1f))
    }

    private fun valueNoise3D(x: Float, y: Float, z: Float, cells: Int, seed: Int): Float {
        val gx = x * cells
        val gy = y * cells
        val gz = z * cells
        val ix = floor(gx).toInt()
        val iy = floor(gy).toInt()
        val iz = floor(gz).toInt()
        val fx = gx - ix
        val fy = gy - iy
        val fz = gz - iz
        val ux = fx * fx * (3f - 2f * fx)
        val uy = fy * fy * (3f - 2f * fy)
        val uz = fz * fz * (3f - 2f * fz)

        val c000 = hash3(ix, iy, iz, cells, seed)
        val c100 = hash3(ix + 1, iy, iz, cells, seed)
        val c010 = hash3(ix, iy + 1, iz, cells, seed)
        val c110 = hash3(ix + 1, iy + 1, iz, cells, seed)
        val c001 = hash3(ix, iy, iz + 1, cells, seed)
        val c101 = hash3(ix + 1, iy, iz + 1, cells, seed)
        val c011 = hash3(ix, iy + 1, iz + 1, cells, seed)
        val c111 = hash3(ix + 1, iy + 1, iz + 1, cells, seed)

        val x00 = c000 + (c100 - c000) * ux
        val x10 = c010 + (c110 - c010) * ux
        val x01 = c001 + (c101 - c001) * ux
        val x11 = c011 + (c111 - c011) * ux
        val y0 = x00 + (x10 - x00) * uy
        val y1 = x01 + (x11 - x01) * uy
        return y0 + (y1 - y0) * uz
    }

    private fun createBaseNoise3D(size: Int): Int {
        val data = ByteBuffer.allocateDirect(size * size * size * 4)
        val inv = 1f / size
        for (z in 0 until size) {
            val fz = z * inv
            for (y in 0 until size) {
                val fy = y * inv
                for (x in 0 until size) {
                    val fx = x * inv
                    val perlin = 0.55f * valueNoise3D(fx, fy, fz, 4, 1) +
                        0.30f * valueNoise3D(fx, fy, fz, 8, 2) +
                        0.15f * valueNoise3D(fx, fy, fz, 16, 3)
                    val w0 = worley3D(fx, fy, fz, 4, 11)
                    val w1 = worley3D(fx, fy, fz, 8, 23)
                    val w2 = worley3D(fx, fy, fz, 14, 37)
                    val pw = (perlin * 0.55f + w0 * 0.45f).coerceIn(0f, 1f)
                    data.put((pw * 255f).toInt().toByte())
                    data.put((w0 * 255f).toInt().toByte())
                    data.put((w1 * 255f).toInt().toByte())
                    data.put((w2 * 255f).toInt().toByte())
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
        val data = ByteBuffer.allocateDirect(size * size * size * 3)
        val inv = 1f / size
        for (z in 0 until size) {
            val fz = z * inv
            for (y in 0 until size) {
                val fy = y * inv
                for (x in 0 until size) {
                    val fx = x * inv
                    val w0 = worley3D(fx, fy, fz, 6, 71)
                    val w1 = worley3D(fx, fy, fz, 10, 89)
                    val w2 = worley3D(fx, fy, fz, 16, 103)
                    data.put((w0 * 255f).toInt().toByte())
                    data.put((w1 * 255f).toInt().toByte())
                    data.put((w2 * 255f).toInt().toByte())
                }
            }
        }
        data.flip()

        val tex = IntArray(1)
        GLES30.glGenTextures(1, tex, 0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_3D, tex[0])
        GLES30.glTexImage3D(
            GLES30.GL_TEXTURE_3D, 0, GLES30.GL_RGB8,
            size, size, size, 0,
            GLES30.GL_RGB, GLES30.GL_UNSIGNED_BYTE, data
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
            val fy = y * inv
            for (x in 0 until size) {
                val fx = x * inv
                val cov = (0.58f * valueNoise3D(fx, fy, 0.2f, 4, 201) +
                    0.28f * valueNoise3D(fx, fy, 0.2f, 8, 211) +
                    0.14f * valueNoise3D(fx, fy, 0.2f, 16, 223)).coerceIn(0f, 1f)
                val height = (0.65f * valueNoise3D(fx, fy, 0.6f, 5, 307) +
                    0.35f * valueNoise3D(fx, fy, 0.6f, 11, 313)).coerceIn(0f, 1f)
                val type = valueNoise3D(fx, fy, 0.9f, 6, 401).coerceIn(0f, 1f)
                val spread = valueNoise3D(fx, fy, 0.4f, 7, 503).coerceIn(0f, 1f)
                data.put((cov * 255f).toInt().toByte())
                data.put((height * 255f).toInt().toByte())
                data.put((type * 255f).toInt().toByte())
                data.put((spread * 255f).toInt().toByte())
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
        val data = ByteBuffer.allocateDirect(size * size)
        for (y in 0 until size) {
            for (x in 0 until size) {
                // Interleaved gradient noise + blue-weighted spatial hash
                val ign = (52.9829189f * (((0.06711056f * x + 0.00583715f * y)) % 1f)) % 1f
                data.put((ign.coerceIn(0f, 1f) * 255f).toInt().toByte())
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
                val maria = valueNoise3D(nx * 0.5f + 0.5f, ny * 0.5f + 0.5f, 0.3f, 5, 701)
                val detail = valueNoise3D(nx * 0.5f + 0.5f, ny * 0.5f + 0.5f, 0.7f, 18, 733)
                val shading = (0.65f + 0.35f * (nx * 0.45f + ny * 0.25f)).coerceIn(0.25f, 1.0f)
                val albedo = ((0.35f + maria * 0.45f + detail * 0.2f) * shading).coerceIn(0.15f, 1.0f)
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

    private fun createWoodTexture(size: Int): Int {
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(Color.rgb(92, 56, 32))
        val p = Paint()
        val planks = 8
        val step = size / planks
        for (i in 0 until planks) {
            val shade = ((i * 19) % 24) - 12
            p.color = Color.rgb(94 + shade, 56 + shade / 2, 32 + shade / 3)
            c.drawRect(0f, (i * step).toFloat(), size.toFloat(), ((i + 1) * step - 2).toFloat(), p)
            // Plank seam
            p.color = Color.rgb(38, 22, 12)
            c.drawRect(0f, ((i + 1) * step - 2).toFloat(), size.toFloat(), ((i + 1) * step).toFloat(), p)
            // Wood grain streaks
            p.color = Color.argb(42, 42, 20, 10)
            p.strokeWidth = 2f
            for (g in 0..4) {
                val yOff = i * step + 5f + g * (step / 5f)
                c.drawLine(0f, yOff, size.toFloat(), yOff + sin(i + g.toFloat()) * 3f, p)
            }
        }
        return uploadBitmap(bmp)
    }

    private fun createDeckTexture(size: Int): Int {
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(Color.rgb(162, 118, 78))
        val p = Paint()
        val planks = 12
        val w = size / planks
        for (i in 0 until planks) {
            val tone = ((i * 13) % 18) - 9
            p.color = Color.rgb(165 + tone, 122 + tone, 80 + tone)
            c.drawRect((i * w).toFloat(), 0f, ((i + 1) * w - 2).toFloat(), size.toFloat(), p)
            p.color = Color.rgb(48, 34, 22)
            c.drawRect(((i + 1) * w - 2).toFloat(), 0f, ((i + 1) * w).toFloat(), size.toFloat(), p)
        }
        return uploadBitmap(bmp)
    }

    private fun createSailTexture(size: Int, withCrest: Boolean): Int {
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(Color.rgb(244, 232, 208))
        val p = Paint(Paint.ANTI_ALIAS_FLAG)

        // Vertical stitched linen panels
        p.color = Color.argb(45, 160, 130, 96)
        p.strokeWidth = 2f
        val cols = 6
        for (i in 1 until cols) {
            val x = (i * size / cols).toFloat()
            c.drawLine(x, 0f, x, size.toFloat(), p)
        }
        // Horizontal reefing bands
        for (j in 1..3) {
            val y = (j * size / 4).toFloat()
            c.drawLine(0f, y, size.toFloat(), y, p)
        }

        if (withCrest) {
            // Royal Galleon crimson & gold cross-crest
            p.color = Color.argb(210, 148, 28, 28)
            p.strokeWidth = size * 0.11f
            val mid = size * 0.5f
            c.drawLine(mid, size * 0.2f, mid, size * 0.8f, p)
            c.drawLine(size * 0.25f, mid, size * 0.75f, mid, p)

            p.color = Color.argb(200, 212, 168, 56)
            p.style = Paint.Style.STROKE
            p.strokeWidth = 4f
            c.drawCircle(mid, mid, size * 0.22f, p)
        }
        return uploadBitmap(bmp)
    }

    private fun createFlagTexture(size: Int): Int {
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(Color.rgb(172, 26, 26))
        val p = Paint()
        p.color = Color.rgb(228, 178, 54)
        c.drawRect(0f, size * 0.42f, size.toFloat(), size * 0.58f, p)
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
