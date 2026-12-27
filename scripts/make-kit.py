"""Draws the bakery's art kit. Run once: python scripts/make-kit.py. The results are checked in."""
import math, os, random
OUT = os.path.join(os.path.dirname(__file__), '..', 'jobs', 'bakery', 'files', 'kit')
def write(name, body, box='0 0 320 320'):
    with open(os.path.join(OUT, name), 'w', encoding='utf-8', newline='\n') as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}">{body}</svg>\n')
def fur(cx, cy, rx, ry, n, amp, seed, a0=0, a1=360, close=True):
    """A shaggy outline: an ellipse whose edge is tufts of hair."""
    r = random.Random(seed); pts = []
    for i in range(n + (0 if close else 1)):
        a = math.radians(a0 + (a1 - a0) * i / n); b = math.radians(a0 + (a1 - a0) * (i + .55) / n)
        out = 1 + amp * (.6 + r.random() * .7)
        pts.append(((cx + rx * math.cos(a), cy + ry * math.sin(a)), (cx + rx * out * math.cos(b), cy + ry * out * math.sin(b))))
    d = f'M{pts[0][0][0]:.0f} {pts[0][0][1]:.0f}'
    for i, (p, tip) in enumerate(pts):
        q = pts[(i + 1) % len(pts)][0] if close or i + 1 < len(pts) else None
        if q: d += f'L{tip[0]:.0f} {tip[1]:.0f}L{q[0]:.0f} {q[1]:.0f}'
    return d + ('Z' if close else '')
CRUST, GOLD, CREAM, DARK = '#a85a24', '#dd9440', '#f7ddb0', '#6d3414'
dot = lambda x, y, r, c: f'<circle cx="{x}" cy="{y}" r="{r}" fill="{c}"/>'
def sprinkle(cx, cy, r, n, seed, c='#fff'):
    g = random.Random(seed); s = ''
    for _ in range(n):
        a, d = g.random() * 6.283, r * math.sqrt(g.random()); s += dot(round(cx + d * math.cos(a)), round(cy + d * math.sin(a)), g.choice([2.5, 3, 4]), c)
    return s
# morning bun: a coil
coil = ''.join(f'{"M" if i == 0 else "L"}{160 + (14 + i * 1.02) * math.cos(i * .21):.1f} {160 + (14 + i * 1.02) * math.sin(i * .21):.1f}' for i in range(98))
write('bun.svg', f'<circle cx="160" cy="160" r="128" fill="{CRUST}"/><circle cx="160" cy="154" r="124" fill="{GOLD}"/><path d="{coil}" fill="none" stroke="{CRUST}" stroke-width="13" stroke-linecap="round"/><path d="{coil}" fill="none" stroke="{CREAM}" stroke-width="3" stroke-linecap="round" transform="translate(-4 -6)"/>{sprinkle(160,152,112,46,3)}')
# country loaf
write('loaf.svg', f'<path d="M26 196c0-78 60-120 134-120s134 42 134 120c0 40-34 56-134 56S26 236 26 196z" fill="{CRUST}"/><path d="M36 184c4-66 58-100 124-100s120 34 124 100c2 34-34 46-124 46S34 218 36 184z" fill="{GOLD}"/>' + ''.join(f'<path d="M{x} {y}q26-46 66-58-22 34-30 78-22-4-36-20z" fill="{CREAM}"/>' for x, y in ((70, 172), (128, 164), (188, 168))) + sprinkle(160, 130, 86, 26, 8, '#fff6e2'))
# almond croissant
write('croissant.svg', f'<path d="M22 214C10 130 74 66 160 66s150 64 138 148c-4 22-34 22-44 2-14-32-46-52-94-52s-80 20-94 52c-10 20-40 20-44-2z" fill="{CRUST}"/><path d="M30 202C24 130 82 76 160 76s136 54 130 126c-4 12-22 10-28-4-16-32-52-50-102-50S74 166 58 198c-6 14-24 16-28 4z" fill="{GOLD}"/>' + ''.join(f'<path d="{p}" fill="none" stroke="{CRUST}" stroke-width="7" stroke-linecap="round"/>' for p in ('M72 118q12 32 8 58', 'M116 88q10 34 8 66', 'M204 88q-10 34-8 66', 'M248 118q-12 32-8 58')) + ''.join(f'<ellipse cx="{x}" cy="{y}" rx="15" ry="7" fill="{CREAM}" transform="rotate({a} {x} {y})"/>' for x, y, a in ((96, 120, -30), (146, 104, 12), (182, 116, -18), (226, 124, 34), (54, 160, 60), (270, 170, -58))))
# cheese scone
write('scone.svg', f'<path d="M50 236c-20-6-22-34-8-50 2-34 20-46 40-48 8-34 40-54 78-54s70 20 78 54c22 2 38 16 40 48 14 16 12 44-8 50-60 12-160 12-220 0z" fill="{CRUST}"/><path d="M62 172c6-22 22-26 34-28 8-30 34-48 64-48s58 18 64 48c14 2 28 8 34 28 6 26-20 24-34 14-18 20-40 14-54 2-14 16-38 16-52 0-20 14-62 14-56-16z" fill="#f3b63c"/><path d="M60 214q100 18 200 0" stroke="{CREAM}" stroke-width="8" fill="none" stroke-linecap="round"/>{sprinkle(160,142,60,18,5,"#fff1b8")}')
# ginger cookie
write('cookie.svg', f'<path d="{fur(160,160,122,122,30,.035,2)}" fill="{CRUST}"/><circle cx="160" cy="156" r="114" fill="#c4742f"/>' + ''.join(f'<path d="{p}" fill="none" stroke="{DARK}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" opacity=".55"/>' for p in ('M92 96l34 26 8 38-26 32', 'M126 122l44-18 38-34', 'M134 160l52 10 26 44', 'M186 170l54-22', 'M108 192l24 44')) + sprinkle(160, 156, 106, 70, 11))
# Biscuit, wire-haired, front on
def dog(extra=''):
    coat, light, ear = '#d8ab72', '#f6e6cb', '#9a5f2c'
    return (f'<path d="{fur(160,330,122,92,26,.10,21,180,360,False)}L282 320L38 320Z" fill="{coat}"/><path d="{fur(160,336,64,96,18,.12,5,180,360,False)}L224 320L96 320Z" fill="{light}"/>{extra}'
      f'<path d="{fur(160,150,100,104,34,.09,7)}" fill="{coat}"/>'
      f'<path d="M66 96C34 84 26 128 40 168c8 8 24 2 30-12 10-20 26-36 38-60-12-14-28-12-42 0z" fill="{ear}"/><path d="M254 96c32-12 40 32 26 72-8 8-24 2-30-12-10-20-26-36-38-60 12-14 28-12 42 0z" fill="{ear}"/>'
      f'<path d="{fur(160,204,74,56,24,.17,13)}" fill="{light}"/><path d="{fur(160,84,34,22,12,.42,9)}" fill="{light}"/>'
      f'{dot(120,146,13,"#1d1712")}{dot(200,146,13,"#1d1712")}{dot(125,141,4.5,"#fff")}{dot(205,141,4.5,"#fff")}'
      f'<path d="{fur(118,118,26,10,10,.55,17)}" fill="{light}"/><path d="{fur(202,118,26,10,10,.55,18)}" fill="{light}"/>'
      f'<path d="M132 176c0-14 56-14 56 0 0 18-16 28-28 28s-28-10-28-28z" fill="#1d1712"/><ellipse cx="150" cy="175" rx="9" ry="4.5" fill="#fff" opacity=".5"/>'
      f'<path d="M160 204v16m0 0q-14 16-30 6m30-6q14 16 30 6" fill="none" stroke="#1d1712" stroke-width="5" stroke-linecap="round"/><path d="M150 229c0 24 22 24 22 0-6 4-16 4-22 0z" fill="#e8697a"/>')
write('biscuit.svg', dog())
knitted = '<path d="M34 320c2-56 50-84 126-84s124 28 126 84z" fill="#c8202f"/>' + ''.join(f'<path d="M{44 - i * 3} {288 + i * 14}' + ''.join(f'l9 {-9 if k % 2 == 0 else 9}' for k in range(27)) + f'" fill="none" stroke="{c}" stroke-width="6"/>' for i, c in enumerate(('#fff', '#14824a'))) + '<path d="M92 252q68 40 136 0l6 22q-74 40-148 0z" fill="#14824a"/>'
write('biscuit-in-sweater.svg', dog(knitted))
# the knit: a chart of stitches, tiled
W, H = 24, 40
grid = [['r'] * W for _ in range(H)]
def put(rows, y, x, c):
    for j, row in enumerate(rows):
        for i, ch in enumerate(row):
            if ch != '.': grid[(y + j) % H][(x + i) % W] = c
for x in range(W):
    grid[0][x] = grid[2][x] = 'w'; grid[1][x] = 'g'; grid[20][x] = grid[22][x] = 'w'; grid[21][x] = 'g'
    grid[4 + (1 if x % 4 in (1, 3) else 2 if x % 4 == 2 else 0)][x] = 'w'; grid[24 + (1 if x % 4 in (1, 3) else 2 if x % 4 == 2 else 0)][x] = 'g'
bone = ['oo.....oo', 'ooooooooo', 'ooooooooo', 'oo.....oo']
put(bone, 11, 1, 'w'); put(bone, 11, 13, 'g')
flake = ['..o.o..', 'o..o..o', '.o.o.o.', '..ooo..', 'ooooooo', '..ooo..', '.o.o.o.', 'o..o..o', '..o.o..']
put(flake, 29, 2, 'w'); put(flake, 29, 14, 'g')
C = {'r': '#c8202f', 'g': '#14824a', 'w': '#fff4e6'}
s = f'<defs><path id="s" d="M0 0L5 5L10 0V6L5 11L0 6Z"/></defs><rect width="{W*10}" height="{H*8}" fill="#8f1220"/>'
for c in 'rgw':
    s += f'<g fill="{C[c]}">' + ''.join(f'<use href="#s" x="{x*10}" y="{y*8-1}"/>' for y in range(H) for x in range(W) if grid[y][x] == c) + '</g>'
write('knit.svg', s, f'0 0 {W*10} {H*8}')
print({f: os.path.getsize(os.path.join(OUT, f)) for f in sorted(os.listdir(OUT))})
