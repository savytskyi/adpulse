#!/usr/bin/env python3
"""Render the AdPulse README GIF and its optional 2x PNG scene previews."""

import argparse
from dataclasses import dataclass
from itertools import pairwise
from pathlib import Path

from PIL import Image, ImageDraw

SIZE = (320, 120)
EXPORT_SIZE = (640, 240)
FPS = 20
LOOP_FRAMES = FPS * 10
DEFAULT_GIF = Path(__file__).resolve().parents[1] / "docs/assets/adpulse-attribution.gif"

# Each pair of hex digits encodes one five-pixel row.
GLYPHS = {
    "A": "0e11111f111111", "B": "1e11111e11111e", "C": "0f10101010100f",
    "D": "1e11111111111e", "E": "1f10101e10101f", "F": "1f10101e101010",
    "G": "0f10101711110f", "H": "1111111f111111", "I": "1f04040404041f",
    "J": "0702020212120c", "K": "11121418141211", "L": "1010101010101f",
    "M": "111b1515111111", "N": "11191915131311", "O": "0e11111111110e",
    "P": "1e11111e101010", "Q": "0e11111115120d", "R": "1e11111e141211",
    "S": "0f10100e01011e", "T": "1f040404040404", "U": "1111111111110e",
    "V": "11111111110a04", "W": "11111115151b11", "X": "11110a040a1111",
    "Y": "11110a04040404", "Z": "1f01020408101f", "0": "0e11131519110e",
    "1": "040c040404040e", "2": "0e11010204081f", "3": "1e01010e01011e",
    "4": "02060a121f0202", "5": "1f10101e01011e", "6": "0e10101e11110e",
    "7": "1f010204080808", "8": "0e11110e11110e", "9": "0e11110f01010e",
    "$": "040f140e051e04", "+": "0004041f040400", "-": "0000001f000000",
    "/": "01010204081010", ".": "00000000000c0c", " ": "00000000000000",
}

# Palette roles are shared so the same drawing primitives work in each scene.
ROLES = (
    "bg", "surface", "well", "grid", "trace", "edge", "dim", "ink", "light",
    "meta", "google", "insta", "telegram", "payment", "green", "white",
)
PALETTES = {
    "copper-board": (
        "0a1515 142525 091b1a 172c2b 465243 9c643f a8a68b ead3aa f4b76b "
        "ff875d f4ce63 e88caa 70cdbe b2bede 99f267 fff4ca"
    ),
    "commodore-terminal": (
        "171638 282350 130f2c 2d2a59 544b89 776bb2 9a91c6 d8ccff a393ff "
        "ff8a86 f8da85 e0a5ff 75dbdc a4baff a5ef8c fcf0ff"
    ),
    "arcade-scoreboard": (
        "160e23 231633 100b1b 281939 563461 9a4f86 bd95b9 f3d1e5 ff7eac "
        "ff8b67 ffce5f f58bdb 6ce1de b5a8ff 96ff75 fff1ef"
    ),
}
SOURCES = (
    ("META ADS", "meta"), ("GOOGLE ADS", "google"),
    ("INSTAGRAM", "insta"), ("TELEGRAM", "telegram"),
)
PAYMENTS = ("STRIPE", "SHOPIFY", "PADDLE")


class Board:
    def __init__(self, theme):
        colors = PALETTES[theme].split()
        self.color = {name: index for index, name in enumerate(ROLES)}
        self.image = Image.new("P", SIZE, self.color["bg"])
        self.image.putpalette(bytes.fromhex("".join(colors)))
        self.draw = ImageDraw.Draw(self.image)

    def box(self, x, y, w, h, color, outline=None):
        self.draw.rectangle(
            (x, y, x + w - 1, y + h - 1),
            fill=self.color[color], outline=self.color[outline] if outline else None,
        )

    def line(self, points, color="trace"):
        self.draw.line(points, fill=self.color[color])

    def label(self, x, y, value, color="ink", scale=1, align="left"):
        width = (len(value) * 6 - 1) * scale
        if align == "center":
            x -= width // 2
        elif align == "right":
            x -= width - 1
        for char in value:
            for row, bits in enumerate(bytes.fromhex(GLYPHS[char])):
                for col in range(5):
                    if bits & (16 >> col):
                        self.box(x + col * scale, y + row * scale, scale, scale, color)
            x += 6 * scale

    def via(self, x, y, color="edge"):
        self.box(x - 1, y - 1, 3, 3, "bg", color)

    def packet(self, x, y, color, direction=1):
        self.box(x - direction * 3, y, 1, 1, color)
        self.box(x - direction, y - 1, 2, 3, color)
        self.box(x, y, 1, 1, "white")

    def arrow(self, x, y, direction, color="dim"):
        self.line([(x - 2 * direction, y - 2), (x, y), (x - 2 * direction, y + 2)], color)

    def grid(self, x0, y0, x1, y1, step=6):
        for y in range(y0, y1, step):
            for x in range(x0, x1, step):
                self.box(x, y, 1, 1, "grid")

    def pins(self, x, y, count, step=5, vertical=False):
        for index in range(count):
            if vertical:
                self.box(x, y + index * step, 3, 1, "dim")
            else:
                self.box(x + index * step, y, 1, 3, "dim")

    def chip(self, x, y, w, title, active=None):
        self.box(x + 2, y + 2, w, 15, "well")
        self.box(x, y, w, 15, "surface", active or "edge")
        self.pins(x + 6, y - 2, (w - 7) // 5)
        self.pins(x + 6, y + 14, (w - 7) // 5)
        if active:
            self.box(x + 3, y + 6, 2, 3, active)
            self.box(x + w - 5, y + 6, 2, 3, active)
        self.label(x + w // 2, y + 4, title, "white" if active else "ink", align="center")

    def provider(self, x, y, w, title, color, input_on_left=False):
        self.box(x, y, w, 13, "surface", "trace")
        pin = x if input_on_left else x + w - 1
        self.box(pin, y + 4, 1, 5, color)
        self.box(x + 4, y + 5, 2, 2, color)
        self.label(x + 10, y + 3, title)

    def burst(self, x, y):
        for dx, dy, color in [
            (-7, -2, "green"), (-5, -6, "green"), (1, -8, "white"),
            (6, -6, "green"), (8, -1, "white"), (-5, 3, "dim"),
            (5, 4, "green"),
        ]:
            self.box(x + dx, y + dy, 1, 1, color)


ACQUISITION = (("GOOGLE ADS", "google"), ("META ADS", "meta"), ("REDDIT ADS", "insta"))
DESTINATIONS = ("WEBSITE", "INSTAGRAM", "APP")
LANES = (44, 63, 82)
TALLY_RESET = 190

# Each stage has three straight routes and two crossover routes.
ACQUISITION_LINKS = ((0, 0), (1, 1), (2, 2), (0, 1), (1, 2))
CHECKOUT_LINKS = ((0, 0), (1, 1), (2, 2), (1, 0), (2, 1))


def stage_route(start_x, end_x, origin, destination):
    y = LANES[origin]
    end_y = LANES[destination]
    if origin == destination:
        return ((start_x, y), (end_x, y))
    bend = (start_x + end_x - abs(end_y - y)) // 2
    return ((start_x, y), (bend, y), (bend + abs(end_y - y), end_y), (end_x, end_y))


def destination_route(index):
    y = LANES[index]
    return ((124, y), (128, y), (133, y + 5), (185, y + 5), (190, y), (194, y))


def trace_pixels(points):
    """Return each raster position along horizontal, vertical or 45° traces."""
    pixels = [points[0]]
    for (x, y), (end_x, end_y) in pairwise(points):
        steps = max(abs(end_x - x), abs(end_y - y))
        pixels.extend(
            (x + (end_x - x) * step // steps, y + (end_y - y) * step // steps)
            for step in range(1, steps + 1)
        )
    return tuple(pixels)


ACQUISITION_ROUTES = {link: stage_route(88, 124, *link) for link in ACQUISITION_LINKS}
CHECKOUT_ROUTES = {link: stage_route(194, 238, *link) for link in CHECKOUT_LINKS}


def destination_node(board, index, active=None):
    lane = LANES[index]
    board.chip(124, lane - 7, 71, DESTINATIONS[index], active)
    board.line(destination_route(index), "dim" if active else "trace")


def copper_board():
    b = Board("copper-board")
    b.box(3, 3, 314, 114, "bg", "edge")
    b.grid(11, 28, 311, 100)
    for x in (7, 312):
        for y in (7, 112):
            b.via(x, y)
    b.label(13, 8, "ADPULSE", "light", scale=2)
    b.label(305, 8, "KNOW WHAT CONVERTS", "ink", align="right")
    b.line([(109, 16), (198, 16), (202, 20), (305, 20)], "trace")
    for x in range(111, 178, 6):
        b.box(x, 15, 2, 3, "edge")

    b.label(13, 27, "AD SOURCES", "dim")
    b.label(159, 27, "DESTINATIONS", "dim", align="center")
    b.label(238, 27, "PAYMENTS", "dim")
    for route in (*ACQUISITION_ROUTES.values(), *CHECKOUT_ROUTES.values()):
        b.line(route)
        if len(route) == 4:
            b.via(*route[1])
    for i, lane in enumerate(LANES):
        name, color = ACQUISITION[i]
        b.provider(13, lane - 6, 76, name, color)
        destination_node(b, i)
        b.provider(238, lane - 6, 69, PAYMENTS[i], "payment", input_on_left=True)
        b.arrow(120, lane, 1)
        b.arrow(234, lane, 1)

    b.box(13, 101, 294, 11, "well", "trace")
    b.label(19, 103, "ATTRIBUTED REVENUE", "dim")
    return b


@dataclass(frozen=True)
class Journey:
    start: int
    source: int
    destination: int
    payment: int
    amount: int
    # Position and facing follow this path for the entire journey.
    path: tuple
    reaches_destination: int
    leaves_destination: int

    @property
    def checkout_frame(self):
        return self.start + len(self.path) - 1


def make_journey(start, source, destination, payment, amount):
    # Sampling each leg at its own speed lets the packet cross a card visibly.
    incoming = trace_pixels(ACQUISITION_ROUTES[source, destination])[::3]
    middle = trace_pixels(destination_route(destination))[::5]
    outgoing = trace_pixels(CHECKOUT_ROUTES[destination, payment])
    path = incoming + middle + outgoing[:-1:4] + (outgoing[-1],)
    return Journey(
        start, source, destination, payment, amount, path, len(incoming),
        len(incoming) + len(middle),
    )


JOURNEYS = tuple(make_journey(*event) for event in (
    # Launch frame, ad source, destination, payment provider, fictional revenue.
    (0, 0, 0, 0, 50), (12, 1, 1, 0, 0), (17, 2, 2, 2, 0),
    (30, 1, 2, 1, 25), (37, 0, 1, 1, 0), (50, 2, 2, 2, 120),
    (64, 0, 0, 0, 0), (73, 1, 1, 1, 50), (84, 2, 2, 1, 0),
    (91, 0, 1, 0, 0), (105, 1, 2, 2, 25), (123, 2, 2, 1, 120),
    (138, 0, 0, 0, 0), (151, 1, 1, 1, 0), (170, 2, 2, 2, 0),
    (191, 0, 1, 1, 0),
))


def draw_pulse(board, path, position, color):
    head = min(position, len(path) - 1)
    for offset in range(7, 0, -1):
        if head >= offset:
            x, y = path[head - offset]
            board.box(x, y, 1, 1, color if offset < 4 else "dim")
    x, y = path[head]
    board.box(x - 1, y - 1, 3, 3, color)
    board.box(x, y, 1, 1, "white")


def draw_celebration(board, x, age):
    for i, (vx, vy) in enumerate((
        (-13, -2), (-10, -5), (-6, -8), (-1, -8), (2, -7), (6, -5),
        (-16, 0), (-10, 2), (-3, 2), (4, 0), (9, -2),
    )):
        px = x + vx * age // 15
        py = 96 + vy * age // 15 + age * age // 180
        color = "white" if (i + age) % 4 == 0 else "green" if age < 12 else "telegram"
        board.box(px, py, 1, 1, color)


def animate_copper(board, frame):
    # Cycle the oscillator pixels and low-contrast points on the PCB.
    for i in range(12):
        phase = (i - frame) % 8
        color = ("white", "light", "edge", "edge", "trace", "trace", "edge", "edge")[phase]
        board.box(111 + i * 6, 15, 2, 3, color)
    for i in range(9):
        x = 11 + 6 * ((i * 13 + frame // 4) % 50)
        y = (34, 94, 34)[i % 3]
        board.box(x, y, 1, 1, "trace")

    pulses = []
    total = 0
    popups = []
    counter_flash = False
    for journey in JOURNEYS:
        age = (frame - journey.start) % LOOP_FRAMES
        color = ACQUISITION[journey.source][1]
        if age < 4:
            y = LANES[journey.source]
            board.box(17, y - 2, 4, 4, color)
            board.box(18, y - 1, 2, 2, "white")
        if journey.reaches_destination <= age < journey.leaves_destination:
            destination_node(board, journey.destination, color)
        if age < len(journey.path):
            pulses.append((journey.path, age, color))

        checkout_age = age - (len(journey.path) - 1)
        if 0 <= checkout_age < 5:
            y = LANES[journey.payment]
            flash = "green" if journey.amount else "payment"
            board.box(238, y - 6, 69, 13, "surface", flash)
            board.box(238, y - 2, 2, 5, flash)
            board.box(242, y - 2, 3, 3, "white")
            board.label(248, y - 3, PAYMENTS[journey.payment], "white")
        if journey.amount and frame >= journey.checkout_frame:
            total += journey.amount
            counter_flash |= frame - journey.checkout_frame < 3
            if checkout_age < 18:
                popups.append((journey.amount, checkout_age))
    for path, age, color in pulses:
        draw_pulse(board, path, age, color)
    for amount, age in popups:
        y = 93 - age // 6
        if amount >= 120:
            draw_celebration(board, 288, age)
        board.label(259, y, f"+${amount}", "green")

    if frame >= TALLY_RESET + 6:
        board.label(300, 103, "$0", "green", align="right")
    else:
        board.label(300, 103, f"${total}", "white" if counter_flash else "green", align="right")
    if TALLY_RESET <= frame < TALLY_RESET + 6:
        # Clear the old fictional tally before the next cycle. The network stays live.
        width = 5 * (frame - TALLY_RESET + 1)
        x = 301 - width
        board.box(x, 102, width, 9, "well")
        board.box(x, 103, 1, 7, "light")


def copper_frame(base, frame):
    board = Board("copper-board")
    board.image = base.image.copy()
    board.draw = ImageDraw.Draw(board.image)
    animate_copper(board, frame)
    return board.image


def save_animation(path):
    base = copper_board()
    frames = [
        copper_frame(base, frame).resize(EXPORT_SIZE, Image.Resampling.NEAREST)
        for frame in range(LOOP_FRAMES)
    ]
    path.parent.mkdir(parents=True, exist_ok=True)
    frames[0].save(
        path, save_all=True, append_images=frames[1:], loop=0,
        duration=1000 // FPS, disposal=1, optimize=True,
    )


def commodore_terminal():
    b = Board("commodore-terminal")
    b.box(3, 3, 314, 114, "surface", "edge")
    b.box(7, 7, 306, 106, "bg")
    b.box(7, 7, 306, 13, "edge")
    b.label(12, 10, "ADPULSE / FLOW MONITOR", "white")
    for x, color in [(291, "green"), (299, "google"), (307, "meta")]:
        b.box(x - 1, 12, 3, 3, "well")
        b.box(x, 13, 1, 1, color)
    for y in range(24, 97, 3):
        b.line([(9, y), (310, y)], "grid")

    b.box(11, 27, 96, 66, "well", "trace")
    b.box(222, 27, 87, 66, "well", "trace")
    b.label(17, 31, "ACQUISITION", "light")
    b.label(228, 31, "PAYMENTS", "light")
    for i, (name, color) in enumerate(SOURCES):
        y = 44 + i * 12
        b.label(22, y, name, "ink")
        b.box(16, y + 2, 3, 3, color)
        turn = 111 + i * 5
        b.line([(96, y + 3), (turn, y + 3), (turn, 48), (133, 48)])
        b.box(95, y + 2, 2, 3, color)
    for i, name in enumerate(PAYMENTS):
        y = 44 + i * 12
        b.line([(186, 48), (214 - i * 6, 48), (214 - i * 6, y + 3), (230, y + 3)])
        b.box(230, y + 2, 2, 3, "payment")
        b.label(237, y, name, "ink")
    b.line([(160, 49), (160, 98)], "edge")
    for y, name, active in [(42, "ADAPTERS", False), (60, "SYNC", True), (78, "ATTRIBUTE", False)]:
        b.box(130, y, 60, 12, "surface", "trace")
        if active:
            b.box(130, y, 60, 12, "edge")
        b.label(160, y + 3, name, "white" if active else "ink", align="center")
    b.arrow(128, 48, 1, "light")
    b.arrow(192, 48, -1, "light")
    b.packet(108, 59, "google")
    b.packet(217, 71, "payment", direction=-1)
    b.label(239, 81, "+$120", "green")
    b.burst(280, 81)

    b.box(11, 98, 298, 12, "well", "trace")
    b.label(17, 101, "DEMO / ATTRIBUTED REVENUE", "dim")
    b.label(302, 101, "$365", "green", align="right")
    return b.image


def arcade_scoreboard():
    b = Board("arcade-scoreboard")
    b.box(3, 3, 314, 114, "bg", "edge")
    b.box(5, 5, 310, 29, "well")
    b.grid(10, 40, 312, 113, step=5)
    b.label(12, 8, "ADPULSE", "light", scale=2)
    b.label(13, 24, "FOLLOW THE MONEY.", "dim")
    b.label(305, 8, "DEMO ATTRIBUTED REV", "ink", align="right")
    b.label(305, 18, "$00415", "green", scale=2, align="right")
    b.line([(8, 35), (309, 35)], "edge")
    for start in range(8, 182, 8):
        b.line([(start, 35), (start + 3, 32)], "light")

    b.label(12, 42, "ACQUISITION", "dim")
    b.label(243, 42, "PAYMENTS", "dim")
    for i, (name, color) in enumerate(SOURCES):
        y = 53 + i * 14
        turn = 95 + (i % 2) * 7
        b.line([(84, y + 6), (turn, y + 6), (turn, 77), (114, 77)])
        b.provider(12, y, 74, name, color)
    for i, name in enumerate(PAYMENTS):
        y = 53 + i * 17
        turn = 236 - (i % 2) * 7
        b.line([(243, y + 6), (turn, y + 6), (turn, 66), (220, 66)])
        b.provider(243, y, 65, name, "payment", input_on_left=True)

    b.box(111, 53, 110, 40, "well", "edge")
    b.label(166, 57, "ATTRIBUTION", "light", align="center")
    b.line([(111, 77), (174, 77)], "edge")
    b.line([(220, 66), (134, 66), (134, 70)])
    b.chip(115, 70, 39, "SYNC")
    b.chip(170, 70, 47, "MATCH", active=True)
    b.arrow(110, 77, 1)
    b.arrow(222, 66, -1)
    b.packet(164, 77, "telegram")
    b.packet(93, 59, "meta")
    b.packet(235, 93, "payment", direction=-1)
    b.line([(192, 87), (192, 93), (200, 101)], "edge")
    b.label(204, 100, "+$25", "green")
    b.burst(235, 100)
    return b.image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    output = parser.add_mutually_exclusive_group()
    output.add_argument("--gif", type=Path, default=DEFAULT_GIF)
    output.add_argument("--output-dir", type=Path, help="export the three static previews")
    args = parser.parse_args()
    if args.output_dir is None:
        save_animation(args.gif)
        return
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for name, scene in [
        ("copper-board", lambda: copper_frame(copper_board(), 87)),
        ("commodore-terminal", commodore_terminal),
        ("arcade-scoreboard", arcade_scoreboard),
    ]:
        scene().resize(EXPORT_SIZE, Image.Resampling.NEAREST).save(args.output_dir / f"{name}.png")


if __name__ == "__main__":
    main()
