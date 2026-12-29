// 中银大厦的灯管又细又亮，采样少的时候边缘是随机的毛刺，动起来会闪。顺着灯管的走向取平均，把毛刺抹平；不跨边，别处不动。
#include <cmath>
#include <vector>
#include <algorithm>
typedef std::vector<float> V;
static void blur(V& a, int W, int H, float s) {  // 可分离高斯
    int r = (int)std::ceil(s * 2.5f); V k(r + 1); float t = 0; for (int i = 0; i <= r; i++) { k[i] = std::exp(-.5f * i * i / (s * s)); t += i ? 2 * k[i] : k[i]; } for (auto& v : k) v /= t; V b(a.size());
#pragma omp parallel for
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { float v = k[0] * a[y * W + x]; for (int i = 1; i <= r; i++) v += k[i] * (a[y * W + std::max(0, x - i)] + a[y * W + std::min(W - 1, x + i)]); b[y * W + x] = v; }
#pragma omp parallel for
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { float v = k[0] * b[y * W + x]; for (int i = 1; i <= r; i++) v += k[i] * (b[std::max(0, y - i) * W + x] + b[std::min(H - 1, y + i) * W + x]); a[y * W + x] = v; }
}
extern "C" void edge(int W, int H, float* img, const float* tube) {  // tube：0 到 1，哪里是灯管
    const float len = 2.5f; int n = W * H, R = (int)std::ceil(len * 2); V t(n * 3), m0(n), s(n), xx(n), yy(n), xy(n);
    auto st = [](float a, float b, float x) { x = std::min(1.f, std::max(0.f, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
#pragma omp parallel for
    for (int i = 0; i < n; i++) { float m = std::max(0.f, std::max(img[i * 3], std::max(img[i * 3 + 1], img[i * 3 + 2]))); m0[i] = m; for (int c = 0; c < 3; c++) t[i * 3 + c] = img[i * 3 + c] / (1 + m); s[i] = std::sqrt(m / (1 + m)); }  // 先把过亮的压到 1 以内，不然平均不了
    blur(s, W, H, .8f);
#pragma omp parallel for
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { int a = std::max(0, y - 1) * W, b = y * W, d = std::min(H - 1, y + 1) * W, p = std::max(0, x - 1), q = std::min(W - 1, x + 1); float gx = (3 * (s[a + q] - s[a + p]) + 10 * (s[b + q] - s[b + p]) + 3 * (s[d + q] - s[d + p])) / 32, gy = (3 * (s[d + p] - s[a + p]) + 10 * (s[d + x] - s[a + x]) + 3 * (s[d + q] - s[a + q])) / 32; int i = b + x; xx[i] = gx * gx; yy[i] = gy * gy; xy[i] = gx * gy; }
    blur(xx, W, H, 2.2f); blur(yy, W, H, 2.2f); blur(xy, W, H, 2.2f); V m1 = m0, ww(n, 0.f);
#pragma omp parallel for schedule(dynamic, 8)
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        int i = y * W + x; if (tube[i] < .02f) continue; float a = xx[i], b = yy[i], c = xy[i], tr = a + b, w = tube[i] * st(.45f, .75f, std::sqrt((a - b) * (a - b) + 4 * c * c) / (tr + 1e-9f)) * st(.01f, .03f, std::sqrt(tr)); if (w < .02f) continue;
        float th = .5f * std::atan2(2 * c, a - b) + 1.5707963f, ux = std::cos(th), uy = std::sin(th), v[3] = {0, 0, 0}, ws = 0, m = 0;
        for (int k = -R; k <= R; k++) { float px = x + ux * k, py = y + uy * k; if (px < 0 || py < 0 || px > W - 1.001f || py > H - 1.001f) continue; int X = (int)px, Y = (int)py; float fx = px - X, fy = py - Y, g = std::exp(-.5f * k * k / (len * len)); const float *p = &t[(Y * W + X) * 3], *q = p + W * 3; for (int e = 0; e < 3; e++) v[e] += g * ((p[e] * (1 - fx) + p[e + 3] * fx) * (1 - fy) + (q[e] * (1 - fx) + q[e + 3] * fx) * fy); ws += g; }
        for (int e = 0; e < 3; e++) { v[e] = t[i * 3 + e] * (1 - w) + v[e] / ws * w; m = std::max(m, v[e]); } m = std::min(m, .99f); for (int e = 0; e < 3; e++) img[i * 3 + e] = v[e] / (1 - m); m1[i] = m / (1 - m); ww[i] = w;
    }
    blur(m0, W, H, 3); blur(m1, W, H, 3);  // 压过再平均会损失一点总亮度，补回来，辉光才不会变弱
#pragma omp parallel for
    for (int i = 0; i < n; i++) if (ww[i] > 0) { float r = 1 + (std::min(2.f, std::max(1.f, m0[i] / std::max(m1[i], 1e-6f))) - 1) * ww[i]; for (int e = 0; e < 3; e++) img[i * 3 + e] *= r; }
}
