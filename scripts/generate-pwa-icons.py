#!/usr/bin/env python3
"""경남회관 NAS PWA 아이콘 생성기.

512x512 / 192x192 PNG 두 장을 만든다. 안드로이드 maskable 아이콘으로도
그대로 쓰기 때문에 배경은 가장자리까지 꽉 채우고, 글리프(폴더+구름)는
안전 영역(지름 80% 원) 안쪽에만 배치한다.

색은 2026-12-17에 파란색(#3b82f6→#1d4ed8)에서 앰버/골드 계열 노란색
(#fbbf24→#f59e0b)으로 바꿨다. 흰 글리프와 노란 배경은 밝기 차가 크지 않아
(명암비 1.7~2.2:1) 작은 크기에서 경계가 뭉개지므로, 글리프 바깥쪽에
짙은 앰버(#b45309, 투명도 약 25%) 테두리를 1~2px 깔아 윤곽을 잡아 준다.

    python3 scripts/generate-pwa-icons.py
"""

from PIL import Image, ImageChops, ImageDraw

S = 4  # 슈퍼샘플링 배율 (안티에일리어싱)

BG_TOP = (251, 191, 36)    # #fbbf24
BG_BOTTOM = (245, 158, 11)  # #f59e0b
EDGE_COLOR = (180, 83, 9)   # #b45309 — 흰 글리프 윤곽용 짙은 앰버
EDGE_ALPHA = 60             # 0~255


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make_base(size):
    """위→아래 노란색(앰버) 그라데이션 배경."""
    strip = Image.new('RGB', (1, 256))
    px = strip.load()
    for y in range(256):
        px[0, y] = lerp(BG_TOP, BG_BOTTOM, y / 255)
    return strip.resize((size, size), Image.BILINEAR)


def folder_and_cloud(size):
    """흰색 폴더 실루엣 + 폴더 안을 뚫은 구름(배경이 비쳐 보임).

    반환값: (glyph_mask, cloud_mask) — 둘 다 size x size 'L' 이미지.
    """
    k = size / 512.0
    glyph = Image.new('L', (size, size), 0)
    gd = ImageDraw.Draw(glyph)

    dy = -26  # 광학적 중심 보정 (폴더 탭 때문에 아래로 쏠려 보이는 것 방지)

    def r(x, y):
        return round(x * k), round((y + dy) * k)

    # 폴더 뒷면 탭
    gd.rounded_rectangle(
        [*r(150, 196), *r(252, 238)],
        radius=round(14 * k),
        fill=255,
    )
    # 폴더 몸통
    gd.rounded_rectangle(
        [*r(150, 220), *r(362, 386)],
        radius=round(22 * k),
        fill=255,
    )

    # 구름 (폴더 안쪽에 뚫을 모양)
    cloud = Image.new('L', (size, size), 0)
    cd = ImageDraw.Draw(cloud)
    cd.ellipse([*r(196, 262), *r(266, 332)], fill=255)   # 왼쪽 봉우리
    cd.ellipse([*r(232, 246), *r(320, 334)], fill=255)   # 가운데 봉우리
    cd.ellipse([*r(288, 268), *r(344, 324)], fill=255)   # 오른쪽 봉우리
    cd.rounded_rectangle([*r(196, 296), *r(344, 336)], radius=round(16 * k), fill=255)

    return glyph, cloud


def dilate(mask, radius):
    """마스크를 상하좌우로 radius 픽셀만큼 넓힌다(모폴로지 팽창, 4방향)."""
    out = mask
    for _ in range(radius):
        acc = out
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            acc = ImageChops.lighter(acc, ImageChops.offset(out, dx, dy))
        out = acc
    return out


def render(target):
    size = target * S
    glyph, cloud = folder_and_cloud(size)

    # 폴더 안쪽에 구름 모양 구멍을 뚫는다(배경이 그대로 비쳐 보임).
    opening = ImageChops.subtract(glyph, cloud)
    mask = opening.resize((target, target), Image.LANCZOS)

    img = make_base(target)

    # 작은 크기에서도 흰 글리프 윤곽이 살아 있게 바깥쪽에 짙은 앰버 테두리를 깐다.
    edge = max(1, round(target * 0.004))  # 512 → 2px, 192 → 1px
    ring = ImageChops.subtract(dilate(mask, edge), mask)
    ring = ring.point(lambda v: round(v * EDGE_ALPHA / 255))
    img = Image.composite(Image.new('RGB', (target, target), EDGE_COLOR), img, ring)

    # 흰색 글리프 얹기
    white = Image.new('RGB', (target, target), (255, 255, 255))
    return Image.composite(white, img, mask)


def main():
    import os

    out_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public')
    os.makedirs(out_dir, exist_ok=True)
    for px in (512, 192):
        image = render(px)
        path = os.path.join(out_dir, f'icon-{px}.png')
        image.save(path, 'PNG', optimize=True)
        print(f'wrote {path} ({image.size[0]}x{image.size[1]})')


if __name__ == '__main__':
    main()
