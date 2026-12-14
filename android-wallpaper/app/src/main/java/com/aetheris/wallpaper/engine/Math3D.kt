package com.aetheris.wallpaper.engine

import android.opengl.Matrix
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

data class Vec3(val x: Float, val y: Float, val z: Float) {
    operator fun plus(o: Vec3) = Vec3(x + o.x, y + o.y, z + o.z)
    operator fun minus(o: Vec3) = Vec3(x - o.x, y - o.y, z - o.z)
    operator fun times(s: Float) = Vec3(x * s, y * s, z * s)

    fun length(): Float = sqrt(x * x + y * y + z * z)
    fun normalized(): Vec3 {
        val len = length().coerceAtLeast(1e-6f)
        return Vec3(x / len, y / len, z / len)
    }

    fun dot(o: Vec3): Float = x * o.x + y * o.y + z * o.z
    fun cross(o: Vec3) = Vec3(
        y * o.z - z * o.y,
        z * o.x - x * o.z,
        x * o.y - y * o.x
    )
}

object Math3D {
    fun lookAt(eye: Vec3, center: Vec3, up: Vec3): FloatArray {
        val m = FloatArray(16)
        Matrix.setLookAtM(m, 0, eye.x, eye.y, eye.z, center.x, center.y, center.z, up.x, up.y, up.z)
        return m
    }

    fun perspective(fovDeg: Float, aspect: Float, near: Float, far: Float): FloatArray {
        val m = FloatArray(16)
        Matrix.perspectiveM(m, 0, fovDeg, aspect.coerceAtLeast(0.1f), near, far)
        return m
    }

    fun multiply(lhs: FloatArray, rhs: FloatArray): FloatArray {
        val res = FloatArray(16)
        Matrix.multiplyMM(res, 0, lhs, 0, rhs, 0)
        return res
    }

    fun invert(src: FloatArray): FloatArray {
        val inv = FloatArray(16)
        if (!Matrix.invertM(inv, 0, src, 0)) {
            Matrix.setIdentityM(inv, 0)
        }
        return inv
    }

    fun identity(): FloatArray {
        val m = FloatArray(16)
        Matrix.setIdentityM(m, 0)
        return m
    }

    fun buildShipModelMatrix(
        pos: Vec3,
        yawRad: Float,
        pitchRad: Float,
        rollRad: Float,
        scale: Float = 1f
    ): FloatArray {
        val m = FloatArray(16)
        Matrix.setIdentityM(m, 0)
        Matrix.translateM(m, 0, pos.x, pos.y, pos.z)
        Matrix.rotateM(m, 0, Math.toDegrees(yawRad.toDouble()).toFloat(), 0f, 1f, 0f)
        Matrix.rotateM(m, 0, Math.toDegrees(pitchRad.toDouble()).toFloat(), 1f, 0f, 0f)
        Matrix.rotateM(m, 0, Math.toDegrees(rollRad.toDouble()).toFloat(), 0f, 0f, 1f)
        if (scale != 1f) Matrix.scaleM(m, 0, scale, scale, scale)
        return m
    }

    fun rotateAxisAngle(v: Vec3, axis: Vec3, rad: Float): Vec3 {
        val k = axis.normalized()
        val c = cos(rad)
        val s = sin(rad)
        val kv = k.dot(v)
        val kCrossV = k.cross(v)
        return Vec3(
            v.x * c + kCrossV.x * s + k.x * kv * (1f - c),
            v.y * c + kCrossV.y * s + k.y * kv * (1f - c),
            v.z * c + kCrossV.z * s + k.z * kv * (1f - c)
        )
    }
}
