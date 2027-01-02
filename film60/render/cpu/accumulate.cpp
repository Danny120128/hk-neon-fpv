// 跨帧累积、雨丝、快门拖影。g++ -O3 -march=native -fopenmp -shared -fPIC acc.cpp -o acc.so
#include <cmath>
#include <cstdint>
#include <cstring>
#include <algorithm>
#include <vector>
#include <atomic>
using std::max; using std::min;
static inline float lum(const float* c) { return 0.2126f * c[0] + 0.7152f * c[1] + 0.0722f * c[2]; }

// 本帧 3x3 邻域里有没有轮廓边或花纹边；near 是其中离镜头最近的那个点（轮廓跟着前面的东西走）
struct Around { int n; size_t r[9]; int near; bool edge; };
static inline Around around(int W, int H, int x, int y, const float* dep, const float* idx, const float* nor, const float* alb) {
    Around a; a.n = 0; a.near = 0; a.edge = false; const size_t p = (size_t)y * W + x; const float Z = dep[p]; float zn = 1e30f; int zx = 0, zy = 0; a.r[a.n++] = p; zn = Z;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        if (!i && !j) continue; const int xx = x + i, yy = y + j; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const size_t r = (size_t)yy * W + xx;
        const float Z1 = dep[r]; const float *N0 = nor + p * 3, *N1 = nor + r * 3; bool d = idx[r] != idx[p] || std::fabs(Z1 - Z) > .04f * min(Z, Z1) || N0[0] * N1[0] + N0[1] * N1[1] + N0[2] * N1[2] < .8f * (N0[0] * N0[0] + N0[1] * N0[1] + N0[2] * N0[2]);
        if (alb && !d) { const float *A0 = alb + p * 3, *A1 = alb + r * 3; d = max(std::fabs(A0[0] - A1[0]), max(std::fabs(A0[1] - A1[1]), std::fabs(A0[2] - A1[2]))) > .12f; }
        if (d) a.edge = true; if (Z1 < zn) zn = Z1, a.near = a.n; a.r[a.n++] = r;
    }
    return a;
}

extern "C" {
// 每个相邻帧 k：mats[k][物体编号] 是 3x4 矩阵，把本帧相机空间的点直接变成那一帧的 (u*w, v*w, w)
// col/alb/nor: K x H x W x 3；dep/idx/tone: K x H x W；c0 是本帧在 K 里的序号
void accumulate(int W, int H, int K, int c0, float fpx, const float* col, const float* alb, const float* nor, const float* dep, const float* idx, const float* tone, const float* rough, const float* lim,
                const float* mats, int nobj, const float* c2w, const float* kw, float sig_tone, float sig_par, int nearest, float* ocol, float* oalb, float* onor, float* owt, float jit) {
    const size_t N = (size_t)W * H;
#pragma omp parallel for schedule(dynamic, 8)
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        const size_t p = (size_t)y * W + x; const float *C0 = col + (c0 * N + p) * 3, *A0 = alb + (c0 * N + p) * 3, *N0 = nor + (c0 * N + p) * 3; const float Z = dep[c0 * N + p]; const int id = (int)(idx[c0 * N + p] + .5f); const float T0 = tone[c0 * N + p];
        double sc[3] = {C0[0], C0[1], C0[2]}, sa[3] = {A0[0], A0[1], A0[2]}, sn[3] = {N0[0], N0[1], N0[2]}, sw = 1; float bl = 0, bg = 0; const float* bc = nullptr;  // 最离谱的那一条光线：比自己那一帧周围亮太多的才算候选
        auto odd = [&](const float* c, float g, float m) { const float l = lum(c); if (l > m && l > bl) bl = l, bg = g, bc = c; }; odd(C0, 1.f, lim[c0 * N + p]);
        const bool sky = !(Z < 5e4f); const float z = sky ? 5e4f : Z; const float X[4] = {(x + .5f - W * .5f) / fpx * z, -(y + .5f - H * .5f) / fpx * z, -z, 1.f};
        const float vdir[3] = {c2w[0] * X[0] + c2w[1] * X[1] + c2w[2] * X[2], c2w[3] * X[0] + c2w[4] * X[1] + c2w[5] * X[2], c2w[6] * X[0] + c2w[7] * X[1] + c2w[8] * X[2]};
        const float *D0 = dep + c0 * N, *I0 = idx + c0 * N; const Around ar = around(W, H, x, y, D0, I0, nor + c0 * N * 3, alb + c0 * N * 3);
        if (id == 100) {  // 海面：看到的是对岸和烟花的倒影，像一个静止的镜中世界，跟着它走；水面自己的法线只用本帧
            const float dl = std::sqrt(X[0] * X[0] + X[1] * X[1] + X[2] * X[2]), e = 1.f + 900.f / dl;
            for (int k = 0; k < K; k++) {
                if (k == c0) continue; const float* M = mats + (size_t)k * nobj * 12; float q[3], m[3]; for (int i = 0; i < 3; i++) m[i] = M[i * 4] * X[0] + M[i * 4 + 1] * X[1] + M[i * 4 + 2] * X[2] + M[i * 4 + 3], q[i] = M[i * 4] * X[0] * e + M[i * 4 + 1] * X[1] * e + M[i * 4 + 2] * X[2] * e + M[i * 4 + 3];
                if (q[2] < .03f || m[2] < .03f) continue; const int u = (int)std::floor(q[0] / q[2]), v = (int)std::floor(q[1] / q[2]); if (u < 0 || v < 0 || u >= W || v >= H) continue; const size_t r = k * N + (size_t)v * W + u; if ((int)(idx[r] + .5f) != 100) continue;
                const float du = m[0] / m[2] - q[0] / q[2], dv = m[1] / m[2] - q[1] / q[2], g = kw[k] * std::exp(-(du * du + dv * dv) / 6.f); if (g < 1e-3f) continue; const float* C1 = col + r * 3; for (int i = 0; i < 3; i++) sc[i] += g * C1[i]; sw += g;
            }
            for (int i = 0; i < 3; i++) ocol[p * 3 + i] = sc[i] / sw, oalb[p * 3 + i] = A0[i], onor[p * 3 + i] = N0[i]; owt[p] = sw; continue;
        }
        if (id < 100 && ar.edge) {
            const size_t e = ar.r[ar.near]; const int ie = (int)(I0[e] + .5f); const float ze = min(D0[e], 5e4f), Xe[4] = {(x + .5f - W * .5f) / fpx * ze, -(y + .5f - H * .5f) / fpx * ze, -ze, 1.f};
            if (ie < 100) for (int k = 0; k < K; k++) {
                if (k == c0) continue;
                const float* M = mats + ((size_t)k * nobj + (ie < nobj ? ie : 0)) * 12; float q[3]; for (int i = 0; i < 3; i++) q[i] = M[i * 4] * Xe[0] + M[i * 4 + 1] * Xe[1] + M[i * 4 + 2] * Xe[2] + M[i * 4 + 3]; if (q[2] < .03f) continue;
                const int u = (int)std::floor(q[0] / q[2]), v = (int)std::floor(q[1] / q[2]); if (u < 0 || v < 0 || u >= W || v >= H) continue;
                const size_t r = k * N + (size_t)v * W + u; const float Z1 = dep[r], *A1 = alb + r * 3, *N1 = nor + r * 3, *C1 = col + r * 3, dz = q[2] - ze; float best = 0;
                for (int m = 0; m < ar.n; m++) {
                    const size_t c = ar.r[m]; if ((int)(idx[r] + .5f) != (int)(I0[c] + .5f)) continue; const bool s1 = !(Z1 < 5e4f), s0 = !(D0[c] < 5e4f); if (s0 != s1) continue; if (!s0 && std::fabs(Z1 - D0[c] - dz) > .03f * D0[c] + .02f) continue;
                    const float *Ac = alb + (c0 * N + c) * 3, *Nc = nor + (c0 * N + c) * 3; float w = 1; const float l = std::sqrt((Nc[0] * Nc[0] + Nc[1] * Nc[1] + Nc[2] * Nc[2]) * (N1[0] * N1[0] + N1[1] * N1[1] + N1[2] * N1[2])); if (l > 1e-3f) { const float cc = (Nc[0] * N1[0] + Nc[1] * N1[1] + Nc[2] * N1[2]) / l; w = cc > .98f ? 1.f : max(0.f, (cc - .6f) / .38f); }
                    const float da = max(std::fabs(Ac[0] - A1[0]), max(std::fabs(Ac[1] - A1[1]), std::fabs(Ac[2] - A1[2]))); w *= std::exp(-da * da * 40.f); if (w > best) best = w; if (best > .95f) break;
                }
                const float dt = tone[r] - T0; const float g = kw[k] * best * std::exp(-dt * dt / (sig_tone * sig_tone * 4)); if (g < 1e-3f) continue;
                for (int i = 0; i < 3; i++) sc[i] += g * C1[i], sa[i] += g * A1[i], sn[i] += g * N1[i]; sw += g; odd(C1, g, lim[r]);
            }
        } else if (id < 100) for (int k = 0; k < K; k++) {
            if (k == c0) continue;
            const float* M = mats + ((size_t)k * nobj + (id < nobj ? id : 0)) * 12; float q[3]; for (int i = 0; i < 3; i++) q[i] = M[i * 4] * X[0] + M[i * 4 + 1] * X[1] + M[i * 4 + 2] * X[2] + M[i * 4 + 3];
            if (q[2] < 0.03f) continue;
            float u = q[0] / q[2] - .5f, v = q[1] / q[2] - .5f; if (u < -.5f || v < -.5f || u > W - .5f || v > H - .5f) continue;
            // 往前冲时近处的墙越来越大，前几帧的一个点会盖住这一帧的好几个点，噪点连成小块，降噪器会当成花纹留下来。随机错开一点，让它还是一粒一粒的
            const float ja = sky ? 0.f : jit * min(1.f, max(0.f, (q[2] / z - 1.02f) * 4.f)); if (ja > 0.f) { uint32_t h = (uint32_t)p * 2654435761u ^ (uint32_t)(k + 1) * 0x9E3779B1u; h ^= h >> 15; h *= 0x85EBCA6Bu; h ^= h >> 13; h *= 0xC2B2AE35u; h ^= h >> 16; u = min(W - 1.001f, max(0.f, u + ja * ((h & 0xFFFF) / 32767.5f - 1.f))); v = min(H - 1.001f, max(0.f, v + ja * ((h >> 16) / 32767.5f - 1.f))); }
            const int x0 = (int)std::floor(u), y0 = (int)std::floor(v); const float fx = u - x0, fy = v - y0; const size_t B = k * N; double wc[3] = {0, 0, 0}, wa[3] = {0, 0, 0}, wn[3] = {0, 0, 0}, ws = 0; float best = 0; size_t rb = 0;
            for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
                const int xx = x0 + i, yy = y0 + j; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
                const size_t r = B + (size_t)yy * W + xx; const float b = (i ? fx : 1 - fx) * (j ? fy : 1 - fy); if (b < 1e-3f) continue;
                const float Z1 = dep[r]; if (sky != !(Z1 < 5e4f)) continue;
                const float *A1 = alb + r * 3, *N1 = nor + r * 3, *C1 = col + r * 3;
                const float nn = N0[0] * N1[0] + N0[1] * N1[1] + N0[2] * N1[2], l0 = N0[0] * N0[0] + N0[1] * N0[1] + N0[2] * N0[2], l1 = N1[0] * N1[0] + N1[1] * N1[1] + N1[2] * N1[2];
                if (!sky) {
                    // 斜着看的面深度变化快，容差随倾角放宽
                    const float dl = std::sqrt(X[0] * X[0] + X[1] * X[1] + X[2] * X[2]) + 1e-9f, slope = 1.f / max(.05f, std::fabs(vdir[0] * N0[0] + vdir[1] * N0[1] + vdir[2] * N0[2]) / dl); const float tol = q[2] * (.004f + 2.2f * slope / fpx); if (std::fabs(Z1 - q[2]) > tol) continue;
                    if ((int)(idx[r] + .5f) != id) continue;
                }
                float wt = b; const float s = l0 * l1; if (s > 1e-6f) { const float c = nn / std::sqrt(s); wt *= c > .98f ? 1.f : max(0.f, (c - .75f) / .23f); }
                float da = 0; for (int i3 = 0; i3 < 3; i3++) da = max(da, std::fabs(A0[i3] - A1[i3])); wt *= std::exp(-da * da * 60.f);
                const float dt = tone[r] - T0; wt *= std::exp(-dt * dt / (sig_tone * sig_tone)); if (wt <= 1e-4f) continue;
                if (nearest) {
                    if (wt <= best) continue;
                    best = wt; rb = r; ws = wt / b; for (int i3 = 0; i3 < 3; i3++) wc[i3] = ws * C1[i3], wa[i3] = ws * A1[i3], wn[i3] = ws * N1[i3];
                    continue;
                }
                for (int i3 = 0; i3 < 3; i3++) wc[i3] += wt * C1[i3], wa[i3] += wt * A1[i3], wn[i3] += wt * N1[i3];
                ws += wt;
            }
            if (ws <= 0) continue;
            float g = kw[k];
            if (!sky && sig_par > 0 && rough[c0 * N + p] < .6f) {  // 湿面上的倒影跟着镜像走，不跟着面走：两者错开多少像素，错得多就少用这一帧
                const float d = std::sqrt(X[0] * X[0] + X[1] * X[1] + X[2] * X[2]), e = 1.f + 12.f / d; float r[3]; const float* S0 = mats + (size_t)k * nobj * 12;
                for (int i = 0; i < 3; i++) r[i] = S0[i * 4] * X[0] * e + S0[i * 4 + 1] * X[1] * e + S0[i * 4 + 2] * X[2] * e + S0[i * 4 + 3];
                if (r[2] > .03f) { const float du = r[0] / r[2] - q[0] / q[2], dv = r[1] / r[2] - q[1] / q[2], s = sig_par * (.35f + 4.f * rough[c0 * N + p]); g *= std::exp(-(du * du + dv * dv) / (s * s)); }
            }
            for (int i3 = 0; i3 < 3; i3++) sc[i3] += g * wc[i3], sa[i3] += g * wa[i3], sn[i3] += g * wn[i3];
            sw += g * ws; if (nearest) odd(col + rb * 3, (float)(g * ws), lim[rb]);
        }
        if (bc && sw > bg + .5) {  // 别的帧同一处都不亮，只有这一条亮得离谱：是噪点，压回正常范围；真的小灯每一帧都亮，不会被压
            double r[3]; for (int i = 0; i < 3; i++) r[i] = sc[i] - (double)bg * bc[i]; const double wo = sw - bg, lo = max(0., (.2126 * r[0] + .7152 * r[1] + .0722 * r[2]) / wo), top = 2 + 8 * lo;
            if (bl > top) for (int i = 0; i < 3; i++) sc[i] = r[i] + bg * bc[i] * (top / bl);
        }
        for (int i = 0; i < 3; i++) ocol[p * 3 + i] = sc[i] / sw, oalb[p * 3 + i] = sa[i] / sw, onor[p * 3 + i] = sn[i] / sw;
        owt[p] = sw;
    }
}
}
extern "C" {
// 第二遍：把相邻帧已经降噪的画面对齐后平均，压住闪动。颜色差得多的不混，免得拖影
void steady(int W, int H, int K, int c0, float fpx, const float* col, const float* nor, const float* dep, const float* idx, const float* rough, const float* mats, int nobj, const float* kw, float sig_col, float sig_par, float* out, float* mv) {
    const size_t N = (size_t)W * H;
#pragma omp parallel for schedule(dynamic, 8)
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        const size_t p = (size_t)y * W + x; const float *C0 = col + (c0 * N + p) * 3, *N0 = nor + (c0 * N + p) * 3; const float Z = dep[c0 * N + p]; const int id = (int)(idx[c0 * N + p] + .5f);
        const bool sky = !(Z < 5e4f); const float z = sky ? 5e4f : Z; const float X[4] = {(x + .5f - W * .5f) / fpx * z, -(y + .5f - H * .5f) / fpx * z, -z, 1.f}; float s[3] = {C0[0], C0[1], C0[2]}, sw = 1; mv[p * 2] = mv[p * 2 + 1] = 0;
        float lo[3], hi[3]; for (int i = 0; i < 3; i++) lo[i] = 1e9f, hi[i] = -1e9f;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { const float* c = col + (c0 * N + (size_t)min(H - 1, max(0, y + j)) * W + min(W - 1, max(0, x + i))) * 3; for (int q = 0; q < 3; q++) lo[q] = min(lo[q], c[q]), hi[q] = max(hi[q], c[q]); }
        const float *D0 = dep + c0 * N, *I0 = idx + c0 * N; const Around ar = around(W, H, x, y, D0, I0, nor + c0 * N * 3, nullptr); const size_t e = ar.edge ? ar.r[ar.near] : p; const int ie = (int)(I0[e] + .5f); const float ze = min(D0[e], 5e4f), Xe[4] = {(x + .5f - W * .5f) / fpx * ze, -(y + .5f - H * .5f) / fpx * ze, -ze, 1.f};
        for (int k = 0; k < K; k++) {
            if (k == c0) continue;
            const float* M = mats + ((size_t)k * nobj + (ie < nobj ? ie : 0)) * 12; float q[3]; for (int i = 0; i < 3; i++) q[i] = M[i * 4] * Xe[0] + M[i * 4 + 1] * Xe[1] + M[i * 4 + 2] * Xe[2] + M[i * 4 + 3];
            if (q[2] < 0.03f) continue;
            if (id == 100) {  // 海面跟着镜中的对岸走，波纹在几帧之间平均一下，闪得慢一点
                const float ev = 1.f + 900.f / std::sqrt(X[0] * X[0] + X[1] * X[1] + X[2] * X[2]); float r[3]; for (int i = 0; i < 3; i++) r[i] = M[i * 4] * X[0] * ev + M[i * 4 + 1] * X[1] * ev + M[i * 4 + 2] * X[2] * ev + M[i * 4 + 3]; if (r[2] < .03f) continue;
                const float du = q[0] / q[2] - r[0] / r[2], dv = q[1] / q[2] - r[1] / r[2], u = r[0] / r[2] - .5f, v = r[1] / r[2] - .5f; if (k == c0 + 1) mv[p * 2] = u - x, mv[p * 2 + 1] = v - y; if (u < 0 || v < 0 || u > W - 1.001f || v > H - 1.001f) continue;
                const int x0 = (int)u, y0 = (int)v; const float fx = u - x0, fy = v - y0; float c[3] = {0, 0, 0}, ws = 0; for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) { const size_t rr = k * N + (size_t)(y0 + j) * W + x0 + i; if ((int)(idx[rr] + .5f) != 100) continue; const float b = (i ? fx : 1 - fx) * (j ? fy : 1 - fy); for (int m = 0; m < 3; m++) c[m] += b * col[rr * 3 + m]; ws += b; } if (ws < .3f) continue;
                const float w = kw[k] * std::exp(-(du * du + dv * dv) / 6.f); for (int i = 0; i < 3; i++) s[i] += w * c[i] / ws; sw += w; continue;
            }
            const float u = q[0] / q[2] - .5f, v = q[1] / q[2] - .5f; if (k == c0 + 1) mv[p * 2] = u - x, mv[p * 2 + 1] = v - y;
            if (id >= 100 || kw[k] <= 0 || u < 0 || v < 0 || u > W - 1.001f || v > H - 1.001f) continue;
            const int x0 = (int)u, y0 = (int)v; const float fx = u - x0, fy = v - y0; float c[3] = {0, 0, 0}, ws = 0;
            for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
                const size_t r = k * N + (size_t)(y0 + j) * W + x0 + i; const float b = (i ? fx : 1 - fx) * (j ? fy : 1 - fy), Z1 = dep[r]; if (ar.edge) { for (int q2 = 0; q2 < 3; q2++) c[q2] += b * col[r * 3 + q2]; ws += b; continue; } if (b < 1e-3f || sky != !(Z1 < 5e4f)) continue;
                if (!sky && (std::fabs(Z1 - q[2]) > q[2] * .03f + .02f || (int)(idx[r] + .5f) != id)) continue;
                const float* N1 = nor + r * 3; if (!sky && N0[0] * N1[0] + N0[1] * N1[1] + N0[2] * N1[2] < .5f * (N0[0] * N0[0] + N0[1] * N0[1] + N0[2] * N0[2])) continue;
                for (int q2 = 0; q2 < 3; q2++) c[q2] += b * col[r * 3 + q2]; ws += b;
            }
            if (ws < .3f) continue;
            float d = 0; for (int i = 0; i < 3; i++) { c[i] /= ws; const float m = .25f * (hi[i] - lo[i]) + 1e-4f; c[i] = min(hi[i] + m, max(lo[i] - m, c[i])); d = max(d, std::fabs(std::log((c[i] + .01f) / (C0[i] + .01f)))); }
            float w = kw[k] * min(1.f, ws) * std::exp(-d * d / (sig_col * sig_col * (ar.edge ? 9.f : 1.f)));
            if (!sky && rough[c0 * N + p] < .6f) { const float dl = std::sqrt(X[0] * X[0] + X[1] * X[1] + X[2] * X[2]), e = 1.f + 12.f / dl; float r[3]; const float* S0 = mats + (size_t)k * nobj * 12; for (int i = 0; i < 3; i++) r[i] = S0[i * 4] * X[0] * e + S0[i * 4 + 1] * X[1] * e + S0[i * 4 + 2] * X[2] * e + S0[i * 4 + 3];
                if (r[2] > .03f) { const float du = r[0] / r[2] - q[0] / q[2], dv = r[1] / r[2] - q[1] / q[2], t = sig_par * (.35f + 4.f * rough[c0 * N + p]); w *= std::exp(-(du * du + dv * dv) / (t * t)); } }
            for (int i = 0; i < 3; i++) s[i] += w * c[i]; sw += w;
        }
        for (int i = 0; i < 3; i++) out[p * 3 + i] = s[i] / sw;
    }
}
// 快门拖影：沿每个点自己的运动方向，取快门开着那一小段的平均
void smear(int W, int H, const float* in, const float* mv, float shutter, float* out) {
#pragma omp parallel for schedule(dynamic, 8)
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        const size_t p = (size_t)y * W + x; float dx = mv[p * 2] * shutter, dy = mv[p * 2 + 1] * shutter, l = std::sqrt(dx * dx + dy * dy); if (l < .6f) { for (int i = 0; i < 3; i++) out[p * 3 + i] = in[p * 3 + i]; continue; }
        if (l > 24.f) dx *= 24.f / l, dy *= 24.f / l, l = 24.f;
        const int n = (int)std::ceil(l) + 1; float s[3] = {0, 0, 0};
        for (int k = 0; k < n; k++) { const float t = n > 1 ? (float)k / (n - 1) : 0, u = min(W - 1.001f, max(0.f, x - dx * t)), v = min(H - 1.001f, max(0.f, y - dy * t)); const int x0 = (int)u, y0 = (int)v; const float fx = u - x0, fy = v - y0; const float *a = in + ((size_t)y0 * W + x0) * 3, *b = a + W * 3; for (int i = 0; i < 3; i++) s[i] += (a[i] * (1 - fx) + a[i + 3] * fx) * (1 - fy) + (b[i] * (1 - fx) + b[i + 3] * fx) * fy; }
        for (int i = 0; i < 3; i++) out[p * 3 + i] = s[i] / n;
    }
}
// 海面倒影：水波是横的，所以只横着平均，波纹留得住、噪点压得下；孤零零的亮点先压到附近平均的几倍以内
void ripple(int W, int H, float* col, const float* idx, float sigma, float cap) {
    std::vector<float> c(col, col + (size_t)W * H * 3); const int R = (int)std::ceil(sigma * 2.5f); auto L = [&](size_t p) { return 0.2126f * c[p * 3] + 0.7152f * c[p * 3 + 1] + 0.0722f * c[p * 3 + 2]; };
#pragma omp parallel for schedule(dynamic, 8)
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        const size_t p = (size_t)y * W + x; if ((int)(idx[p] + .5f) != 100) continue; float m = 0; int n = 0; for (int j = -2; j <= 2; j++) for (int i = -8; i <= 8; i += 2) { const int xx = x + i, yy = y + j; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const size_t q = (size_t)yy * W + xx; if ((int)(idx[q] + .5f) == 100) m += L(q), n++; }
        m = cap * m / max(1, n) + 1e-4f; float s[3] = {0, 0, 0}, w = 0; for (int i = -R; i <= R; i++) { const int xx = x + i; if (xx < 0 || xx >= W) continue; const size_t q = (size_t)y * W + xx; if ((int)(idx[q] + .5f) != 100) continue; const float l = L(q), g = std::exp(-.5f * i * i / (sigma * sigma)), f = g * (l > m ? m / l : 1.f); for (int k = 0; k < 3; k++) s[k] += f * c[q * 3 + k]; w += g; }
        for (int k = 0; k < 3; k++) col[p * 3 + k] = s[k] / w;
    }
}
// 雨丝：每条投影成一段细线，按真实粗细算覆盖率，被前面的东西挡住就不画
// 雨滴往下落的同时镜头也在走：上端用快门打开时的镜头，下端用快门关上时的镜头，所以飞得越快雨丝越斜
// 光照：雨丝是半透光的，主要看它背后的灯；seg 每条 (底 xyz, 顶 xyz, 半径)；lamp 每盏 (xyz, 朝向 xyz, rgb 功率, 类型 1 面光 0 点光 -cos 半角 聚光)
int rain(int W, int H, float* img, const float* dep, const float* seg, int ns, const float* off, int nb, const float* cam, const float* cam1, const float* eye, const float* lamp, int nl, float fpx, float gain, float amax) {
    struct Q { float sx, sy, ex, ey, sz, ez, wd, a, L[3]; }; std::vector<Q> V;
    #pragma omp parallel
    { std::vector<Q> v;
    #pragma omp for schedule(dynamic, 64) collapse(2) nowait
    for (int b = 0; b < nb; b++) for (int s = 0; s < ns; s++) {
        const float* q = seg + s * 7; float P[2][3], S[2][3], md[3], d2 = 0; for (int e = 0; e < 2; e++) for (int i = 0; i < 3; i++) P[e][i] = q[e * 3 + i] + off[b * 3 + i];
        for (int i = 0; i < 3; i++) { md[i] = .5f * (P[0][i] + P[1][i]) - eye[i]; d2 += md[i] * md[i]; } if (d2 > 14.f * 14.f || d2 < .16f) continue;
        bool ok = true; for (int e = 0; e < 2 && ok; e++) { const float* M = e ? cam : cam1; for (int i = 0; i < 3; i++) S[e][i] = M[i * 4] * P[e][0] + M[i * 4 + 1] * P[e][1] + M[i * 4 + 2] * P[e][2] + M[i * 4 + 3]; if (S[e][2] < .12f) ok = false; else S[e][0] /= S[e][2], S[e][1] /= S[e][2]; } if (!ok) continue;
        if (max(S[0][0], S[1][0]) < 0 || min(S[0][0], S[1][0]) > W || max(S[0][1], S[1][1]) < 0 || min(S[0][1], S[1][1]) > H) continue;
        const float dist = std::sqrt(d2), f0 = min(1.f, max(0.f, (dist - .45f) / 1.05f)) * amax; if (f0 <= .002f) continue;
        Q r; float m[3], nh[2] = {-md[0], -md[1]}, ln = std::sqrt(nh[0] * nh[0] + nh[1] * nh[1]) + 1e-6f; nh[0] /= ln; nh[1] /= ln; for (int i = 0; i < 3; i++) m[i] = md[i] + eye[i], r.L[i] = 0;
        for (int l = 0; l < nl; l++) {
            const float* g = lamp + l * 10; float u[3], r2 = 0; for (int i = 0; i < 3; i++) { u[i] = g[i] - m[i]; r2 += u[i] * u[i]; } if (r2 > 45.f * 45.f) continue;
            const float r1 = std::sqrt(r2 + 1e-6f), ct = -(u[0] * g[3] + u[1] * g[4] + u[2] * g[5]) / r1; float k; if (g[9] > .5f) { if (ct <= 0) continue; k = ct; } else { if (g[9] < 0 && ct < -g[9]) continue; k = .25f; }
            k *= (.7f * max(0.f, -(u[0] * nh[0] + u[1] * nh[1]) / r1) + .06f) / (9.87f * (r2 + .04f)); for (int i = 0; i < 3; i++) r.L[i] += k * g[6 + i] * gain;
        }
        r.sx = S[0][0]; r.sy = S[0][1]; r.sz = S[0][2]; r.ex = S[1][0]; r.ey = S[1][1]; r.ez = S[1][2]; r.wd = 1.6f * q[6] * fpx / (.5f * (S[0][2] + S[1][2])); r.a = f0; v.push_back(r);
    }
    #pragma omp critical
    V.insert(V.end(), v.begin(), v.end()); }
    std::sort(V.begin(), V.end(), [](const Q& a, const Q& b) { return a.sz + a.ez > b.sz + b.ez || (a.sz + a.ez == b.sz + b.ez && a.sx < b.sx); });
    #pragma omp parallel for schedule(static)
    for (int y = 0; y < H; y++) for (const Q& q : V) {
        if (y + 2 < min(q.sy, q.ey) || y - 1 > max(q.sy, q.ey)) continue;
        const float ux = q.ex - q.sx, uy = q.ey - q.sy, l2 = ux * ux + uy * uy, ll = std::sqrt(l2); if (ll < .3f) continue; const float hw = max(1.f, q.wd * .5f + .5f);
        float xa = min(q.sx, q.ex), xb = max(q.sx, q.ex); if (std::fabs(uy) > 1e-3f) { const float t0 = (y - .5f - q.sy) / uy, t1 = (y + 1.5f - q.sy) / uy, x0 = q.sx + t0 * ux, x1 = q.sx + t1 * ux; xa = max(xa, min(x0, x1)); xb = min(xb, max(x0, x1)); } const float pad = hw * ll / max(std::fabs(uy), .05f * ll) + 1; 
        for (int x = max(0, (int)std::floor(xa - pad)); x <= min(W - 1, (int)std::ceil(xb + pad)); x++) {
            const float px = x + .5f - q.sx, py = y + .5f - q.sy, t = (px * ux + py * uy) / l2; if (t <= 0 || t >= 1) continue; const float dd = std::fabs(px * uy - py * ux) / ll, cov = q.wd < 1 ? q.wd * max(0.f, 1 - dd) : min(1.f, max(0.f, q.wd * .5f + .5f - dd)); if (cov <= 0) continue;
            const size_t p = (size_t)y * W + x; if (q.sz + t * (q.ez - q.sz) > dep[p]) continue;
            const float a = q.a * min(1.f, t / .22f) * min(1.f, (1 - t) / .28f), al = cov * (1 - (1 - a) * (1 - a)); for (int i = 0; i < 3; i++) img[p * 3 + i] += (q.L[i] - img[p * 3 + i]) * al;
        }
    }
    return (int)V.size();
}
}
