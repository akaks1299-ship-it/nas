#!/usr/bin/env python3
"""경남회관 NAS PWA 아이콘 생성기.

512x512 / 192x192 PNG 두 장을 만든다. 안드로이드 maskable 아이콘으로도
그대로 쓰기 때문에 배경은 가장자리까지 꽉 채우고, 글리프(폴더+구름)는
안전 영역(지름 80% 원) 안쪽에만 배치한다.

    python3 scripts/generate-pwa-icons.py
"""

from PIL import Image, ImageChops, ImageDraw

S = 4  # 슈퍼샘플링 배율 (안티에일리어싱)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make_base(size):
    """위→아래 파란색 그라데이션 배경."""
    top = (59, 130, 246)    # #3b82f6
    bottom = (29, 78, 216)  # #1d4ed8
    img = Image.new('RGB', (size, size), bottom)
    d = ImageDraw.Draw(img)
    for y in range(size):
        d.line([(0, y), (size, y)], fill=lerp(top, bottom, y / (size - 1)))
    return img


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


def render(target):
    size = target * S
    img = make_base(size)
    glyph, cloud = folder_and_cloud(size)

    # 폴더 안쪽에 구름 모양 구멍을 뚫는다(배경이 그대로 비쳐 보임).
    opening = ImageChops.subtract(glyph, cloud)

    # 흰색 글리프 얹기
    white = Image.new('RGB', (size, size), (255, 255, 255))
    out = Image.composite(white, img, opening)

    return out.resize((target, target), Image.LANCZOS)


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
