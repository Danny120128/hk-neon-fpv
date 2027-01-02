// 两层合成用：干净层（自发光、几何，无噪点）+ 余下的光（反射、散射、照明，有噪点）
// g++ -O3 -march=native -fopenmp -shared -fPIC two.cpp -o two.so
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>
using std::max; using std::min;
static inline float lum(const float* c) { return 0.2126f * c[0] + 0.7152f * c[1] + 0.0722f * c[2]; }
extern "C" {
// 自发光在 3x3 里变化小的点才能拿来估计“余下的光”，灯管边上的点一条光线打中打不中差太多
void flat(int W, int H, const float* e, uint8_t* ok, float rel, float abs_) {
#pragma omp parallel for
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        float lo = 1e30f, hi = -1e30f; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { const float l = lum(e + ((size_t)min(H - 1, max(0, y + j)) * W + min(W - 1, max(0, x + i))) * 3); lo = min(lo, l); hi = max(hi, l); }
        ok[(size_t)y * W + x] = hi - lo < abs_ + rel * lum(e + ((size_t)y * W + x) * 3);
    }
}
// 跨帧收集：rem 余下的光，hit 这条光线有没有穿过雾打到东西，ok 能不能用。几何是准的，所以筛得严
void gather(int W, int H, int K, int c0, float fpx, const float* rem, const uint8_t* hit, const uint8_t* ok, const float* alb, const float* nor, const float* dep, const float* idx, const float* tone, const float* rough, const float* mats, int nobj, const float* kw, float sig_tone, float sig_par, float cap, float* ocol, float* ohit, float* owt) {
    const size_t N = (size_t)W * H;
#pragma omp parallel for schedule(dynamic, 8)
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        const size_t p = (size_t)y * W + x, P = c0 * N + p; const float Z = dep[P]; const int id = (int)(idx[P] + .5f); const bool sky = !(Z < 5e4f), water = id == 100; const float z = sky ? 5e4f : Z, rg = rough[P];
        const float X[4] = {(x + .5f - W * .5f) / fpx * z, -(y + .5f - H * .5f) / fpx * z, -z, 1.f}, dl = std::sqrt(X[0] * X[0] + X[1] * X[1] + X[2] * X[2]); const float *A0 = alb + P * 3, *N0 = nor + P * 3; const float l0 = N0[0] * N0[0] + N0[1] * N0[1] + N0[2] * N0[2];
        double s[3] = {0, 0, 0}, sw = 0, h = 0, hw = 0;
        for (int k = 0; k < K; k++) {
            const float g0 = kw[k]; if (g0 <= 0 || (id == 200 && k != c0)) continue;
            size_t r; float g = g0;
            if (k == c0) r = p; else {
                const float* M = mats + ((size_t)k * nobj + (id < nobj ? id : 0)) * 12; const float e = water ? 1.f + 900.f / dl : 1.f; float q[3], m[3];  // 海面上看到的是对岸的倒影，跟着对岸走
                for (int i = 0; i < 3; i++) m[i] = M[i * 4] * X[0] + M[i * 4 + 1] * X[1] + M[i * 4 + 2] * X[2] + M[i * 4 + 3], q[i] = M[i * 4] * X[0] * e + M[i * 4 + 1] * X[1] * e + M[i * 4 + 2] * X[2] * e + M[i * 4 + 3];
                if (q[2] < .03f || m[2] < .03f) continue; const int u = (int)std::floor(q[0] / q[2]), v = (int)std::floor(q[1] / q[2]); if (u < 0 || v < 0 || u >= W || v >= H) continue; r = (size_t)v * W + u; const size_t R = k * N + r;
                const float Z1 = dep[R]; if (sky != !(Z1 < 5e4f) || (int)(idx[R] + .5f) != id) continue;
                if (water) { const float du = m[0] / m[2] - q[0] / q[2], dv = m[1] / m[2] - q[1] / q[2]; g *= std::exp(-(du * du + dv * dv) / 9.f); }
                else if (!sky) {
                    const float *N1 = nor + R * 3, *A1 = alb + R * 3, nn = N0[0] * N1[0] + N0[1] * N1[1] + N0[2] * N1[2], l1 = N1[0] * N1[0] + N1[1] * N1[1] + N1[2] * N1[2];
                    const float slope = 1.f / max(.05f, std::fabs(X[0] * N0[0] + X[1] * N0[1] + X[2] * N0[2]) / dl); if (std::fabs(Z1 - m[2]) > m[2] * (.006f + 2.5f * min(8.f, slope) / fpx)) continue;
                    if (l0 * l1 > 1e-6f) { const float c = nn / std::sqrt(l0 * l1); g *= c > .97f ? 1.f : max(0.f, (c - .7f) / .27f); }
                    const float da = max(std::fabs(A0[0] - A1[0]), max(std::fabs(A0[1] - A1[1]), std::fabs(A0[2] - A1[2]))); g *= std::exp(-da * da * 40.f);
                    if (rg < .6f) { const float e2 = 1.f + 12.f / dl; float t[3]; const float* S0 = mats + (size_t)k * nobj * 12; for (int i = 0; i < 3; i++) t[i] = S0[i * 4] * X[0] * e2 + S0[i * 4 + 1] * X[1] * e2 + S0[i * 4 + 2] * X[2] * e2 + S0[i * 4 + 3]; if (t[2] > .03f) { const float du = t[0] / t[2] - m[0] / m[2], dv = t[1] / t[2] - m[1] / m[2], w = sig_par * (.35f + 4.f * rg); g *= std::exp(-(du * du + dv * dv) / (w * w)); } }
                }
                const float dt = tone[R] - tone[P]; g *= std::exp(-dt * dt / (sig_tone * sig_tone));
            }
            if (g < 1e-4f) continue; const size_t R = k * N + r; h += g * hit[R]; hw += g; if (!ok[R]) continue;
            const float *c = rem + R * 3; const float l = lum(c), f = l > cap ? cap / l : 1.f; for (int i = 0; i < 3; i++) s[i] += g * f * c[i]; sw += g;
        }
        for (int i = 0; i < 3; i++) ocol[p * 3 + i] = sw > 0 ? s[i] / sw : 0; owt[p] = sw; ohit[p] = hw > 0 ? h / hw : 1;
    }
}
// 光线穿过雾和云打到东西的比例：同一深度附近的点一起平均，得到平滑的透过率
void trans(int W, int H, const float* hit, const float* wt, const float* dep, int rad, float sig_z, float* out) {
#pragma omp parallel for schedule(dynamic, 8)
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        const size_t p = (size_t)y * W + x; const float Z = dep[p]; if (!(Z < 5e4f)) { out[p] = 1; continue; } const float lz = std::log(Z), is = 1.f / (.5f * rad * rad); float s = 0, w = 0;
        for (int j = -rad; j <= rad; j += 2) for (int i = -rad; i <= rad; i += 2) {
            const int xx = x + i, yy = y + j; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const size_t r = (size_t)yy * W + xx; const float Z1 = dep[r]; if (!(Z1 < 5e4f)) continue; const float d = (std::log(Z1) - lz) / sig_z; if (d * d > 9) continue; const float g = std::exp(-d * d - (i * i + j * j) * is) * wt[r]; s += g * hit[r]; w += g;
        }
        out[p] = w > 0 ? s / w : hit[p];
    }
}
// 没有可用样本的点，从旁边同一表面借
void fill(int W, int H, float* col, float* wt, const float* dep, const float* nor, int rad) {
    std::vector<float> c(col, col + (size_t)W * H * 3);
#pragma omp parallel for schedule(dynamic, 8)
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        const size_t p = (size_t)y * W + x; if (wt[p] >= .8f) continue; const float Z = min(dep[p], 5e4f), *N0 = nor + p * 3; float s[3] = {c[p * 3] * wt[p], c[p * 3 + 1] * wt[p], c[p * 3 + 2] * wt[p]}, w = wt[p];
        for (int r = 1; r <= rad && w < 2.5f; r++) for (int j = -r; j <= r; j++) for (int i = -r; i <= r; i++) {
            if (max(std::abs(i), std::abs(j)) != r) continue; const int xx = x + i, yy = y + j; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const size_t q = (size_t)yy * W + xx; if (wt[q] <= 0) continue; const float Z1 = min(dep[q], 5e4f); const float d = std::fabs(Z1 - Z) / (.05f * Z); const float *N1 = nor + q * 3, nn = N0[0] * N1[0] + N0[1] * N1[1] + N0[2] * N1[2];
            const float g = wt[q] * std::exp(-d * d) * (nn > .8f || Z >= 5e4f ? 1.f : .15f) / (r * r) + 1e-6f; for (int m = 0; m < 3; m++) s[m] += g * c[q * 3 + m]; w += g;
        }
        if (w > 0) for (int m = 0; m < 3; m++) col[p * 3 + m] = s[m] / w;
    }
}
// 浅景深：弥散圆直径（像素）按镜头算好传进来。近处糊会盖住远处，远处糊不会盖住近处的清楚边
void lens(int W, int H, const float* in, const float* coc, const float* dep, float* out) {
    static const int NS = 48; float ox[NS], oy[NS]; for (int i = 0; i < NS; i++) { const float r = std::sqrt((i + .5f) / NS), a = i * 2.39996323f; ox[i] = r * std::cos(a); oy[i] = r * std::sin(a); }
    std::vector<float> mx((size_t)W * H); 
#pragma omp parallel for
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { float m = 0; for (int j = -8; j <= 8; j += 4) for (int i = -8; i <= 8; i += 4) { const size_t q = (size_t)min(H - 1, max(0, y + j)) * W + min(W - 1, max(0, x + i)); if (dep[q] <= dep[(size_t)y * W + x] || !(i | j)) m = max(m, coc[q]); } mx[(size_t)y * W + x] = m; }
#pragma omp parallel for schedule(dynamic, 8)
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        const size_t p = (size_t)y * W + x; const float R = .5f * mx[p]; if (R < .55f) { for (int m = 0; m < 3; m++) out[p * 3 + m] = in[p * 3 + m]; continue; }
        float s[3] = {0, 0, 0}, w = 0; const float Z = dep[p]; const int n = R < 2 ? 16 : R < 5 ? 32 : NS, st = NS / n;
        for (int i = 0; i < NS; i += st) {
            const float u = min(W - 1.001f, max(0.f, x + ox[i] * R)), v = min(H - 1.001f, max(0.f, y + oy[i] * R)); const int xi = (int)(u + .5f), yi = (int)(v + .5f); const size_t q = (size_t)yi * W + xi; const float d = std::sqrt(ox[i] * ox[i] + oy[i] * oy[i]) * R, c = .5f * (dep[q] > Z * 1.02f ? min(coc[q], coc[p]) : coc[q]); const float g = min(1.f, max(0.f, c - d + 1.f)); if (g <= 0) continue;
            const int x0 = (int)u, y0 = (int)v; const float fx = u - x0, fy = v - y0; const float *a = in + ((size_t)y0 * W + x0) * 3, *b = a + W * 3; for (int m = 0; m < 3; m++) s[m] += g * ((a[m] * (1 - fx) + a[m + 3] * fx) * (1 - fy) + (b[m] * (1 - fx) + b[m + 3] * fx) * fy); w += g;
        }
        if (w <= 0) { for (int m = 0; m < 3; m++) out[p * 3 + m] = in[p * 3 + m]; continue; } for (int m = 0; m < 3; m++) out[p * 3 + m] = s[m] / w;
    }
}
}
