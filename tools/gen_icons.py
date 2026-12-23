#!/usr/bin/env python3
"""生成插件图标：蓝底圆角方块 + 白色 X 字形。纯标准库，4x 超采样抗锯齿。"""
import zlib, struct, os

OUT = os.path.join(os.path.dirname(__file__), '..', 'icons')
os.makedirs(OUT, exist_ok=True)

def write_png(path, w, h, rows):
    raw = b''.join(b'\x00' + b''.join(struct.pack('BBBB', *px) for px in row) for row in rows)
    def chunk(typ, data):
        return struct.pack('>I', len(data)) + typ + data + struct.pack('>I', zlib.crc32(typ + data) & 0xffffffff)
    ihdr = struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))

def dist_to_seg(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    L2 = dx * dx + dy * dy
    t = 0 if L2 == 0 else max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / L2))
    cx, cy = x1 + t * dx, y1 + t * dy
    return ((px - cx) ** 2 + (py - cy) ** 2) ** 0.5

def render(size):
    S = 4
    W = size * S
    u = W / 128.0                      # 128 设计空间 -> 实际像素
    radius = 28 * u
    hw = 8.5 * u                       # X 笔画半宽
    x1, y1, x2, y2 = 37 * u, 31 * u, 91 * u, 97 * u
    x3, y3 = 91 * u, 31 * u
    x4, y4 = 37 * u, 97 * u
    rows = []
    for oy in range(size):
        row = []
        for ox in range(size):
            ar = ag = ab = aa = 0.0
            for sy in range(S):
                for sx in range(S):
                    px = (ox * S + sx + 0.5)
                    py = (oy * S + sy + 0.5)
                    # 圆角矩形背景
                    inside = True
                    cx = min(max(px, radius), W - radius)
                    cy = min(max(py, radius), W - radius)
                    if (px - cx) ** 2 + (py - cy) ** 2 > radius * radius:
                        inside = False
                    if not inside:
                        continue
                    r, g, b = 29, 155, 240   # X 蓝 #1D9BF0
                    a = 255.0
                    # 白色 X 字形
                    if min(dist_to_seg(px, py, x1, y1, x2, y2),
                           dist_to_seg(px, py, x3, y3, x4, y4)) <= hw:
                        r, g, b = 255, 255, 255
                    ar += r; ag += g; ab += b; aa += a
            n = S * S
            row.append((int(ar / n), int(ag / n), int(ab / n), int(aa / n)))
        rows.append(row)
    return rows

for s in (16, 32, 48, 128):
    write_png(os.path.join(OUT, f'icon{s}.png'), s, s, render(s))
    print(f'icon{s}.png ok')