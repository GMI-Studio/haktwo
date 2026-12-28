"use strict";
// Procedurally drawn travel prints, 240 x 101. No images, fonts or network.
// window.paintSkyline(canvas, event) reads id, title, city, region, country,
// mode and venue. The reviewed eight keep the c245414 drawing, call for call.
(() => {
  const W = 240,
    H = 101,
    LIMIT = 64,
    SNOW = "#fff8e0";
  const cache = new Map();
  const packed = new Map();

  // Every shape is an opaque, whole-pixel rectangle, so it is filled in memory
  // and sent to the canvas once.
  function surface() {
    const buffer = new ArrayBuffer(W * H * 4);
    const px = new Uint32Array(buffer);
    function rect(x, y, w, h, c) {
      const x0 = Math.max(0, x),
        x1 = Math.min(W, x + w),
        y1 = Math.min(H, y + h);
      if (x1 <= x0) return;
      let v = packed.get(c);
      if (v === undefined) {
        const n = parseInt(c.slice(1), 16);
        v =
          (0xff000000 |
            ((n & 255) << 16) |
            (n & 0xff00) |
            ((n >>> 16) & 255)) >>>
          0;
        packed.set(c, v);
      }
      for (let j = Math.max(0, y); j < y1; j++)
        px.fill(v, j * W + x0, j * W + x1);
    }
    // Rows from y0 to y1 (exclusive) whose half width runs from a to b.
    function slope(cx, y0, y1, a, b, c) {
      for (let y = y0; y < y1; y++) {
        const half = Math.round(a + ((b - a) * (y - y0)) / (y1 - y0 || 1));
        rect(cx - half, y, 2 * half + 1, 1, c);
      }
    }
    function dome(cx, base, rx, ry, c) {
      for (let y = 0; y <= ry; y++) {
        const half = Math.round(rx * Math.sqrt(1 - (y / (ry + 0.5)) ** 2));
        rect(cx - half, base - y, 2 * half + 1, 1, c);
      }
    }
    function line(x0, y0, x1, y1, c, gap = 1) {
      const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      for (let i = 0; i <= n; i += gap)
        rect(
          Math.round(x0 + ((x1 - x0) * i) / n),
          Math.round(y0 + ((y1 - y0) * i) / n),
          1,
          1,
          c,
        );
    }
    return { buffer, rect, slope, dome, line };
  }

  function random(text) {
    let seed = [...text].reduce(
      (n, c) => (Math.imul(31, n) + c.charCodeAt()) >>> 0,
      0,
    );
    return (limit) => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return Math.floor((seed / 4294967296) * limit);
    };
  }

  // sky, haze, far, mid, ink, light, sun
  const palette = (s) => s.split(" ").map((c) => "#" + c);
  const P = {
    toronto: palette("d2e4ed f6edd3 a8b8d0 5277aa 142d53 ffd99f f44921"),
    hamilton: palette("ecd3bd ffde92 d89071 b55030 441e38 f8e6bb ef3b12"),
    montreal: palette("deddf7 ffdfde b7afd8 7269a6 272449 fddd91 ff573e"),
    teal: palette("c4e5e4 ffefc2 92b9b2 438893 0a3645 ffe698 ff733e"),
    pacific: palette("cfe7ea fde8cf 9fc0c6 3f7f8c 14343f ffd98a f25c2a"),
    atlantic: palette("d5dfe9 f4e6da a9b4c4 6a5f73 2a2238 ffd58f e4572e"),
    prairie: palette("cfe3f0 fbeab0 b9b98a 7d8a45 2f3a22 fff0b0 ee8a1e"),
    alpine: palette("c9def2 eef0f6 93a9c9 4a6491 1c2a47 ffe3a3 ff7a45"),
    desert: palette("f3dcc1 ffd9a0 cf9a78 a8603f 4a2430 ffeab5 e8481c"),
    mediterranean: palette("cbe4f0 fff0cf d8ab8e b4553a 3b2340 ffe9a8 f59e22"),
    northern: palette("d8e6e8 f1ece2 9db3b4 456b70 132d35 ffdc8c ef6a4c"),
    saffron: palette("f7dfc9 ffd08a d69a87 9a4a63 3c1c44 ffe7a0 f0581f"),
    plum: palette("e3dcf0 ffdcd6 b4aacb 5d5a8c 222144 ffd98c ee3f3a"),
    tropic: palette("c6ebe2 fdf0c0 8cc4ad 2f8272 0c3b3a ffe48f ff6b4a"),
    highland: palette("d6e6e4 ffe5ae bcae85 7f6a43 33261f ffedac e85d23"),
    andes: palette("cfe6f3 ffe4c4 c99bb0 8a4f7d 2e1f47 ffdf7e ff5a36"),
    night: palette("17213f 243059 3d4a7d 2c3862 0b1025 ffd977 f1e7c6"),
  };

  // The original print. Keep the order of rand() calls: it is the artwork.
  function classic(s, e, rand) {
    const { rect } = s;
    const [sky, haze, far, mid, ink, light, sun] =
      e.city === "Toronto"
        ? P.toronto
        : e.city === "Hamilton"
          ? P.hamilton
          : e.city === "Montréal"
            ? P.montreal
            : P.teal;
    rect(0, 0, 240, 101, sky);
    for (let y = 30; y < 78; y++)
      for (let x = 0; x < 240; x++)
        if (rand(45) < y - 27) rect(x, y, 1, 1, haze);
    let sx = 64 + rand(36);
    for (let y = -17; y <= 17; y++) {
      const r = Math.round(Math.sqrt(289 - y * y));
      rect(sx - r, 39 + y, 2 * r + 1, 1, sun);
    }
    for (let i = 0; i < 14; i++) {
      let x = rand(220),
        y = 13 + rand(32);
      rect(x, y, 8 + rand(30), 1, SNOW);
      rect(x + 4, y - 1, rand(9), 1, SNOW);
    }
    for (let i = 0; i < 5; i++) {
      let x = 103 + rand(28),
        y = 15 + rand(15);
      rect(x, y, 1, 1, ink);
      rect(x - 1, y - 1, 1, 1, ink);
      rect(x + 1, y - 1, 1, 1, ink);
    }
    for (const [color, height] of [
      [far, 31],
      [mid, 24],
      [ink, 14],
    ]) {
      for (let x = -1; x < 240; ) {
        let w = 4 + rand(11),
          y = 76 - rand(height) - 5;
        rect(x, y, w, 81 - y, color);
        rect(x + 1, y - 2, rand(w - 1), 2, color);
        if (rand(3) === 1) rect(x + 2, y - 6, 1, 6, color);
        if (color !== far)
          for (let i = x + 2; i < x + w - 1; i += 3)
            for (let j = y + 2; j < 77; j += 3)
              if (rand(4) === 1) rect(i, j, 1, 1, light);
        x += w + rand(3);
      }
      if (color === mid && e.city === "Toronto") {
        rect(158, 5, 1, 69, ink);
        rect(157, 19, 3, 55, ink);
        rect(156, 47, 5, 25, ink);
        rect(155, 60, 7, 16, ink);
        rect(151, 31, 15, 4, ink);
        rect(153, 29, 11, 7, ink);
        rect(151, 32, 15, 1, light);
        rect(155, 36, 7, 2, ink);
        rect(157, 20, 3, 2, sun);
        for (let x = -20; x <= 20; x++)
          rect(
            128 + x,
            67 - Math.round(Math.sqrt(400 - x * x) * 0.46),
            1,
            14,
            ink,
          );
      } else if (color === mid) {
        for (const x of [47, 178]) {
          rect(x, 39, 4, 42, ink);
          rect(x + 1, 33, 2, 9, ink);
        }
        for (let x = 0; x < 240; x++) {
          const y = Math.round(57 - 18 * ((x - 113) / 66) ** 2);
          if (x >= 48 && x <= 180) {
            rect(x, y, 1, 1, ink);
            if (x % 5 === 0) rect(x, y, 1, 63 - y, ink);
          }
        }
        rect(0, 62, 240, 2, ink);
      }
    }
    rect(0, 77, 240, 24, mid);
    rect(0, 77, 240, 2, ink);
    for (let i = 0; i < 420; i++) {
      const x = rand(240),
        y = 79 + rand(22);
      rect(
        x,
        y,
        rand(10),
        1,
        Math.abs(x - sx) < 13
          ? rand(2)
            ? sun
            : light
          : rand(3)
            ? ink
            : far,
      );
    }
  }

  // ---- Places -------------------------------------------------------------

  const fold = (x) =>
    String(x || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();

  // palette, land, buildings, trees, ground
  const look = (colors, land, build, trees, ground = "water") => ({
    colors,
    land,
    build,
    trees,
    ground,
  });
  function areas(groups) {
    const out = new Map();
    for (const [codes, value] of groups)
      for (const code of codes.split(" ")) out.set(code, value);
    return out;
  }
  const US = areas([
    ["CA OR", look("pacific", "hills", "mixed", "palm")],
    ["WA", look("northern", "mountain", "mixed", "pine")],
    ["HI", look("tropic", "mountain", "flat", "palm")],
    ["CO UT ID MT WY AK", look("alpine", "mountain", "campus", "pine", "field")],
    ["AZ NM NV", look("desert", "mesa", "flat", "cactus", "sand")],
    ["NY NJ MA CT RI PA DE DC", look("atlantic", "coast", "gable", "leafy")],
    ["MD VA NC SC GA", look("atlantic", "hills", "campus", "leafy", "field")],
    ["AL MS LA TN KY AR WV", look("highland", "hills", "campus", "leafy")],
    ["NH VT ME", look("northern", "forest", "gable", "pine")],
    ["MI WI MN", look("northern", "forest", "campus", "pine")],
    ["FL", look("tropic", "coast", "flat", "palm")],
    [
      "IL IN IA KS NE MO OH OK SD ND TX",
      look("prairie", "plain", "campus", "leafy", "field"),
    ],
  ]);
  const CANADA = areas([
    ["BC", look("pacific", "mountain", "towers", "pine")],
    ["AB", look("alpine", "mountain", "towers", "pine", "field")],
    ["MB SK", look("prairie", "plain", "campus", "leafy", "field")],
    ["NS NB NL PE", look("northern", "coast", "gable", "pine")],
    ["YT NT NU", look("alpine", "mountain", "gable", "pine")],
  ]);
  const WORLD = areas([
    ["GB IE", look("atlantic", "hills", "gable", "leafy")],
    ["NO IS", look("northern", "mountain", "gable", "pine")],
    ["SE FI DK EE LV LT", look("northern", "forest", "gable", "pine")],
    ["DE NL BE LU PL CZ SK HU", look("montreal", "hills", "gable", "leafy")],
    ["CH AT SI", look("alpine", "mountain", "gable", "pine", "field")],
    [
      "FR IT ES PT GR HR MT CY RS RO BG",
      look("mediterranean", "hills", "roofs", "leafy"),
    ],
    ["IN PK BD LK", look("saffron", "hills", "flat", "palm")],
    ["NP BT", look("alpine", "mountain", "flat", "pine", "field")],
    ["JP KR CN TW HK MO", look("plum", "mountain", "towers", "leafy")],
    ["SG MY ID TH VN PH KH", look("tropic", "hills", "towers", "palm")],
    [
      "AE SA QA KW BH OM JO EG",
      look("desert", "mesa", "flat", "palm", "sand"),
    ],
    ["MA TN DZ IL LB", look("mediterranean", "hills", "flat", "palm")],
    ["TR", look("mediterranean", "hills", "roofs", "leafy")],
    ["NG GH CI SN CM", look("highland", "coast", "towers", "palm")],
    ["KE ET RW UG TZ ZM ZW", look("highland", "hills", "towers", "leafy")],
    ["ZA NA BW", look("highland", "mountain", "mixed", "leafy")],
    ["MX GT CR PA DO CU PR", look("andes", "mountain", "flat", "palm")],
    ["CO EC PE BO CL", look("andes", "mountain", "roofs", "leafy")],
    ["BR UY AR PY VE", look("tropic", "hills", "mixed", "palm")],
    ["JM TT BS BB", look("tropic", "coast", "flat", "palm")],
    ["LR SL GM TG BJ CD CG GA AO MZ MG", look("highland", "hills", "mixed", "palm")],
    ["AU", look("pacific", "coast", "mixed", "leafy")],
    ["NZ", look("pacific", "mountain", "gable", "pine")],
    ["KZ UZ KG AZ GE AM", look("desert", "mountain", "mixed", "leafy")],
    ["UA", look("prairie", "plain", "roofs", "leafy", "field")],
  ]);
  const ELSEWHERE = [
    look("teal", "hills", "mixed", "leafy"),
    look("atlantic", "coast", "gable", "leafy"),
    look("teal", "plain", "mixed", "leafy"),
    look("pacific", "plain", "towers", "leafy", "field"),
  ];

  // ---- Landmarks, centred near x = 120 so narrow crops keep them ----------

  const windows = (s, rand, x, y, w, h, c) => {
    for (let i = x; i < x + w; i += 3)
      for (let j = y; j < y + h; j += 3) if (rand(3)) s.rect(i, j, 1, 1, c);
  };
  const MARKS = {
    newyork(s, c) {
      const { rect } = s;
      rect(108, 46, 25, 31, c.ink);
      rect(111, 34, 19, 12, c.ink);
      rect(114, 23, 13, 11, c.ink);
      rect(117, 18, 7, 5, c.ink);
      rect(119, 13, 3, 5, c.ink);
      rect(120, 2, 1, 11, c.ink);
      windows(s, c.rand, 111, 37, 19, 38, c.light);
    },
    goldengate(s, c) {
      const { rect, line } = s;
      for (const x of [78, 158]) {
        rect(x, 22, 3, 58, c.sun);
        rect(x + 6, 22, 3, 58, c.sun);
        for (const y of [24, 36, 48]) rect(x, y, 9, 3, c.sun);
      }
      for (let x = 0; x < W; x++) {
        const y =
          x < 78
            ? Math.round(62 - 39 * (x / 78) ** 2)
            : x < 167
              ? Math.round(56 - 33 * ((x - 122.5) / 44) ** 2)
              : Math.round(62 - 39 * ((W - x) / 73) ** 2);
        rect(x, y, 1, 1, c.sun);
        if (x % 6 === 0) line(x, y, x, 63, c.sun);
      }
      rect(0, 63, W, 3, c.sun);
    },
    hoover(s, c) {
      const { rect, dome, slope } = s;
      rect(113, 30, 15, 47, c.ink);
      rect(115, 24, 11, 6, c.ink);
      dome(120, 23, 6, 7, c.sun);
      rect(120, 12, 1, 5, c.ink);
      for (const x of [116, 120, 124]) rect(x, 34, 2, 6, c.light);
      for (const [x, w] of [
        [70, 36],
        [135, 38],
      ]) {
        rect(x, 64, w, 13, c.ink);
        slope(x + (w >> 1), 59, 64, w / 2 - 4, w / 2, c.sun);
        for (let i = x + 3; i < x + w - 3; i += 6) rect(i, 69, 3, 8, c.light);
      }
    },
    seattle(s, c) {
      const { rect, slope, line } = s;
      line(112, 76, 119, 36, c.ink);
      line(128, 76, 121, 36, c.ink);
      rect(119, 30, 3, 47, c.ink);
      slope(120, 29, 33, 13, 5, c.ink);
      rect(106, 27, 29, 2, c.ink);
      slope(120, 22, 27, 4, 11, c.ink);
      rect(112, 26, 17, 1, c.light);
      rect(120, 12, 1, 10, c.ink);
    },
    chicago(s, c) {
      const { rect } = s;
      rect(108, 38, 25, 39, c.ink);
      rect(108, 27, 17, 11, c.ink);
      rect(116, 14, 9, 13, c.ink);
      rect(117, 5, 1, 9, c.ink);
      rect(123, 3, 1, 11, c.ink);
      windows(s, c.rand, 110, 30, 14, 45, c.light);
      rect(140, 42, 11, 35, c.ink);
      windows(s, c.rand, 141, 44, 10, 30, c.light);
    },
    boston(s, c) {
      const { rect, dome, slope } = s;
      rect(84, 61, 73, 16, c.ink);
      rect(104, 54, 33, 7, c.ink);
      dome(120, 53, 14, 13, c.ink);
      rect(118, 36, 5, 4, c.ink);
      slope(120, 49, 54, 0, 17, c.ink);
      for (let x = 108; x <= 132; x += 4) rect(x, 62, 2, 13, c.light);
      for (const x of [88, 94, 146, 152]) rect(x, 66, 2, 8, c.light);
    },
    london(s, c) {
      const { rect, slope } = s;
      rect(132, 26, 13, 51, c.ink);
      rect(130, 24, 17, 14, c.ink);
      s.dome(138, 35, 5, 4, c.light);
      s.dome(138, 31, 4, 3, c.light);
      rect(138, 28, 1, 4, c.ink);
      rect(139, 31, 3, 1, c.ink);
      slope(138, 12, 24, 0, 7, c.ink);
      rect(138, 5, 1, 8, c.ink);
      rect(76, 62, 56, 15, c.ink);
      for (let x = 77; x < 130; x += 6) slope(x + 1, 55, 62, 0, 2, c.ink);
      for (let x = 79; x < 130; x += 4) rect(x, 65, 1, 8, c.light);
    },
    paris(s, c) {
      const { rect, slope } = s;
      rect(120, 7, 1, 9, c.ink);
      slope(120, 15, 40, 1, 5, c.ink);
      slope(120, 40, 59, 5, 11, c.ink);
      slope(120, 59, 77, 11, 25, c.ink);
      s.dome(120, 77, 14, 12, c.haze);
      rect(108, 58, 25, 3, c.ink);
      rect(113, 40, 15, 3, c.ink);
      for (let y = 18; y < 57; y += 5) rect(119, y, 3, 1, c.light);
    },
    berlin(s, c) {
      const { rect, slope } = s;
      rect(120, 3, 1, 14, c.ink);
      for (let y = 5; y < 16; y += 4) rect(120, y, 1, 2, c.sun);
      rect(119, 16, 3, 9, c.ink);
      s.dome(120, 32, 8, 7, c.ink);
      for (let y = 33; y <= 39; y++) {
        const half = Math.round(8 * Math.sqrt(1 - ((y - 32) / 7.5) ** 2));
        rect(120 - half, y, 2 * half + 1, 1, c.ink);
      }
      rect(113, 32, 15, 1, c.light);
      slope(120, 39, 77, 2, 4, c.ink);
    },
    amsterdam(s, c) {
      const { rect, slope } = s;
      let x = 72;
      for (let i = 0; x < 166; i++) {
        const w = 13 + c.rand(3) * 2,
          top = 46 + c.rand(10),
          mid = x + (w >> 1),
          body = i % 2 ? c.ink : c.mid;
        rect(x, top, w, 77 - top, body);
        if (c.rand(2)) slope(mid, top - 8, top, 1, w >> 1, body);
        else {
          rect(x + 3, top - 4, w - 6, 4, body);
          rect(x + 5, top - 8, w - 10, 4, body);
        }
        rect(mid, top - 10, 1, 3, c.ink);
        for (let j = top + 3; j < 72; j += 7)
          for (let k = x + 2; k < x + w - 3; k += 4) rect(k, j, 2, 4, c.light);
        x += w + 1;
      }
    },
    tokyo(s, c) {
      const { rect, slope, line } = s;
      slope(74, 31, 77, 7, 68, c.far);
      slope(74, 31, 39, 7, 19, SNOW);
      for (let x = 58; x < 92; x += 7) slope(x, 39, 44, 2, 0, SNOW);
      rect(136, 8, 1, 12, c.sun);
      slope(136, 19, 52, 1, 6, c.sun);
      slope(136, 52, 77, 6, 17, c.sun);
      line(136, 62, 128, 76, c.haze);
      line(136, 62, 144, 76, c.haze);
      for (const y of [30, 43, 61]) rect(130, y, 13, 2, SNOW);
      rect(129, 50, 15, 4, c.sun);
    },
    seoul(s, c) {
      const { rect, slope } = s;
      s.dome(120, 77, 62, 27, c.ink);
      rect(119, 21, 3, 30, c.ink);
      rect(115, 29, 11, 8, c.ink);
      rect(116, 31, 9, 2, c.light);
      slope(120, 25, 29, 1, 4, c.ink);
      rect(120, 9, 1, 13, c.sun);
      for (let x = 66; x < 176; x += 7)
        rect(x, 68 + c.rand(7), 1, 1, c.light);
    },
    taipei(s, c) {
      const { rect, slope } = s;
      slope(120, 59, 77, 7, 11, c.ink);
      for (let i = 0; i < 7; i++) slope(120, 17 + i * 6, 23 + i * 6, 9, 6, c.ink);
      for (let i = 0; i < 8; i++) rect(117, 22 + i * 6, 7, 1, c.light);
      rect(118, 11, 5, 6, c.ink);
      rect(120, 3, 1, 8, c.ink);
    },
    hongkong(s, c) {
      const { rect, line, slope } = s;
      s.dome(70, 77, 80, 29, c.far);
      rect(111, 29, 15, 48, c.ink);
      slope(118, 18, 29, 0, 7, c.ink);
      rect(115, 7, 1, 14, c.ink);
      rect(121, 9, 1, 13, c.ink);
      for (let y = 32; y < 70; y += 14) {
        line(111, y, 125, y + 14, c.light);
        line(125, y, 111, y + 14, c.light);
      }
      for (const [x, y] of [
        [92, 42],
        [134, 36],
        [148, 50],
      ]) {
        rect(x, y, 11, 77 - y, c.ink);
        windows(s, c.rand, x + 2, y + 3, 9, 72 - y, c.light);
      }
    },
    singapore(s, c) {
      const { rect, slope, line } = s;
      for (const x of [94, 115, 136]) {
        slope(x + 5, 31, 77, 3, 6, c.ink);
        windows(s, c.rand, x + 3, 35, 6, 39, c.light);
      }
      rect(86, 27, 72, 4, c.ink);
      slope(122, 31, 33, 32, 30, c.ink);
      line(158, 27, 166, 25, c.ink);
      line(158, 30, 166, 25, c.ink);
      s.dome(70, 77, 17, 10, c.ink);
      for (let x = 56; x <= 84; x += 7) line(70, 76, x, 68, c.light);
    },
    kualalumpur(s, c) {
      const { rect, slope } = s;
      for (const x of [108, 134]) {
        rect(x - 7, 42, 15, 35, c.ink);
        rect(x - 5, 31, 11, 11, c.ink);
        rect(x - 3, 23, 7, 8, c.ink);
        slope(x, 16, 23, 0, 3, c.ink);
        rect(x, 7, 1, 10, c.ink);
        for (let y = 26; y < 75; y += 4) rect(x - 4, y, 9, 1, c.light);
      }
      rect(115, 47, 13, 3, c.ink);
      s.line(115, 57, 121, 50, c.ink);
      s.line(128, 57, 121, 50, c.ink);
    },
    delhi(s, c) {
      const { rect } = s;
      rect(98, 34, 45, 43, c.ink);
      rect(95, 33, 51, 4, c.ink);
      rect(103, 26, 35, 7, c.ink);
      rect(100, 30, 41, 1, c.light);
      s.dome(120, 25, 9, 3, c.ink);
      rect(111, 55, 19, 22, c.haze);
      s.dome(120, 55, 9, 9, c.haze);
      for (const x of [101, 133]) rect(x, 52, 7, 12, c.mid);
      rect(98, 44, 45, 1, c.light);
    },
    mumbai(s, c) {
      const { rect, slope } = s;
      rect(88, 49, 65, 28, c.ink);
      rect(106, 37, 29, 12, c.ink);
      for (const x of [91, 108, 132, 149]) {
        rect(x - 3, 37, 7, 12, c.ink);
        s.dome(x, 36, 3, 4, c.ink);
      }
      s.dome(120, 36, 10, 6, c.ink);
      rect(112, 59, 17, 18, c.haze);
      slope(120, 49, 59, 0, 8, c.haze);
      for (const x of [95, 143]) {
        rect(x, 62, 6, 15, c.haze);
        s.dome(x + 3, 62, 3, 4, c.haze);
      }
      rect(88, 46, 65, 2, c.light);
    },
    bengaluru(s, c) {
      const { rect, slope } = s;
      rect(72, 57, 97, 20, c.ink);
      for (let x = 76; x < 168; x += 5) rect(x, 62, 2, 11, c.light);
      rect(100, 50, 41, 7, c.ink);
      slope(120, 43, 50, 0, 22, c.ink);
      rect(110, 38, 21, 7, c.ink);
      s.dome(120, 37, 10, 11, c.ink);
      rect(120, 20, 1, 7, c.ink);
      for (const x of [78, 162]) {
        rect(x - 4, 50, 9, 7, c.ink);
        s.dome(x, 49, 4, 5, c.ink);
      }
    },
    hyderabad(s, c) {
      const { rect } = s;
      rect(100, 44, 41, 33, c.ink);
      for (const x of [97, 143]) {
        rect(x - 3, 27, 7, 50, c.ink);
        for (const y of [34, 44]) rect(x - 5, y, 11, 2, c.ink);
        s.dome(x, 26, 4, 6, c.ink);
        rect(x, 17, 1, 4, c.ink);
      }
      rect(111, 61, 19, 16, c.haze);
      s.dome(120, 61, 9, 9, c.haze);
      for (let x = 103; x < 139; x += 7) rect(x, 46, 3, 5, c.light);
      rect(100, 42, 41, 2, c.light);
    },
    dubai(s, c) {
      const { rect, slope } = s;
      rect(120, 2, 1, 12, c.ink);
      for (const [top, half] of [
        [13, 1],
        [23, 3],
        [34, 5],
        [46, 8],
        [60, 11],
      ])
        rect(120 - half, top, 2 * half + 1, 77 - top, c.ink);
      for (let y = 18; y < 74; y += 5) rect(120, y, 1, 2, c.light);
      // The sail-shaped tower by the water.
      for (let y = 44; y < 77; y++)
        rect(150, y, Math.round(13 * Math.sqrt((y - 44) / 33)) + 1, 1, c.ink);
      rect(150, 37, 1, 7, c.ink);
    },
    cairo(s, c) {
      for (const [x, top, half] of [
        [82, 49, 31],
        [164, 56, 23],
        [123, 33, 46],
      ]) {
        s.slope(x, top, 77, 0, half, c.mid);
        for (let y = top; y < 77; y++)
          s.rect(x, y, Math.round(((y - top) / (77 - top)) * half) + 1, 1, c.ink);
      }
    },
    nairobi(s, c) {
      const { rect, slope } = s;
      rect(113, 29, 15, 48, c.ink);
      for (let y = 32; y < 74; y += 4) rect(113, y, 15, 1, c.light);
      slope(120, 22, 27, 5, 14, c.ink);
      rect(106, 27, 29, 2, c.ink);
      rect(117, 18, 7, 4, c.ink);
      rect(120, 9, 1, 9, c.ink);
      slope(150, 58, 67, 6, 18, c.ink);
      rect(136, 67, 29, 10, c.ink);
    },
    lagos(s, c) {
      const { rect, line } = s;
      for (const [x, y, w] of [
        [66, 49, 11],
        [80, 56, 13],
        [150, 45, 12],
        [165, 53, 11],
      ]) {
        rect(x, y, w, 77 - y, c.ink);
        windows(s, c.rand, x + 2, y + 3, w - 2, 70 - y, c.light);
      }
      // The cable-stayed Lekki-Ikoyi bridge.
      line(112, 76, 120, 14, c.ink);
      line(113, 76, 121, 14, c.ink);
      line(128, 76, 121, 14, c.ink);
      line(127, 76, 120, 14, c.ink);
      for (let i = 1; i <= 6; i++) {
        line(120, 16 + i * 4, 120 - i * 9, 68, c.ink);
        line(121, 16 + i * 4, 121 + i * 9, 68, c.ink);
      }
      rect(58, 68, 126, 3, c.ink);
    },
    capetown(s, c) {
      const { rect, slope, line } = s;
      slope(120, 36, 77, 50, 92, c.mid);
      for (let x = 74; x < 168; x += 3 + c.rand(4))
        rect(x, 35 + c.rand(2), 3, 2, c.mid);
      // Gullies down the flat face.
      for (let x = 80; x < 166; x += 14 + c.rand(6)) {
        const bend = x - 4 + c.rand(9),
          foot = 50 + c.rand(8);
        line(x, 39, bend, foot, c.ink, 2);
        line(bend, foot, bend - 3 + c.rand(7), 70, c.ink, 2);
      }
      slope(44, 48, 77, 0, 34, c.ink);
      slope(195, 56, 77, 3, 30, c.ink);
    },
    sydney(s, c) {
      const { rect } = s;
      for (let x = 0; x < 101; x++) {
        const y = Math.round(34 + 30 * ((x - 50) / 50) ** 2);
        rect(x, y, 1, 2, c.mid);
        rect(x, Math.min(y + 10, 66), 1, 1, c.mid);
        if (x % 7 === 0) rect(x, y, 1, 66 - y, c.mid);
      }
      rect(0, 64, 112, 3, c.mid);
      for (const [x, top, w] of [
        [103, 50, 17],
        [116, 39, 22],
        [134, 46, 19],
        [150, 58, 12],
      ])
        for (let y = top; y < 72; y++) {
          const edge = Math.round(w * Math.sqrt((y - top) / (72 - top)));
          rect(x, y, edge, 1, SNOW);
          rect(x + edge, y, 2, 1, c.ink);
        }
      rect(98, 71, 72, 6, c.ink);
    },
    rio(s, c) {
      const { rect, line } = s;
      s.dome(70, 77, 44, 22, c.mid);
      for (let y = 30; y < 77; y++) {
        const t = (y - 30) / 47;
        const half = Math.round(9 + 24 * t ** 2.2);
        const lift = y < 36 ? 36 - y : 0;
        rect(140 - half + lift, y, 2 * (half - lift) + 1, 1, c.ink);
      }
      line(73, 55, 136, 30, c.ink);
      rect(100, 45, 7, 5, c.sun);
      rect(103, 43, 1, 2, c.ink);
    },
    mexicocity(s, c) {
      const { rect, slope } = s;
      rect(102, 71, 37, 6, c.ink);
      rect(107, 66, 27, 5, c.ink);
      rect(113, 58, 15, 8, c.ink);
      rect(118, 25, 5, 33, c.ink);
      rect(116, 23, 9, 3, c.ink);
      slope(120, 15, 23, 1, 2, c.sun);
      s.line(120, 18, 112, 12, c.sun);
      s.line(120, 18, 128, 12, c.sun);
      rect(119, 11, 3, 4, c.sun);
    },
    vancouver(s, c) {
      const { rect, slope } = s;
      rect(76, 70, 88, 7, c.ink);
      for (let i = 0; i < 5; i++) {
        const x = 88 + i * 16;
        slope(x, 52, 70, 0, 9, SNOW);
        rect(x, 46, 1, 8, c.ink);
      }
      for (let x = 80; x < 162; x += 5) rect(x, 72, 2, 3, c.light);
    },
    calgary(s, c) {
      const { rect, slope } = s;
      slope(120, 30, 77, 2, 4, c.ink);
      slope(120, 24, 30, 11, 4, c.ink);
      rect(109, 19, 23, 5, c.ink);
      rect(110, 21, 21, 1, c.light);
      rect(117, 14, 7, 5, c.sun);
      rect(120, 6, 1, 8, c.ink);
    },
    ottawa(s, c) {
      const { rect, slope } = s;
      rect(66, 62, 108, 15, c.ink);
      for (const x of [68, 90, 150, 171]) slope(x, 51, 62, 0, 5, c.ink);
      rect(113, 30, 15, 47, c.ink);
      slope(120, 13, 30, 0, 8, c.sun);
      rect(120, 5, 1, 9, c.ink);
      s.dome(120, 39, 4, 4, c.light);
      for (let x = 70; x < 170; x += 5) rect(x, 66, 2, 6, c.light);
    },
  };

  // name, country, city, palette, land, buildings, trees, ground
  const CITIES = [
    ["newyork", "US", /^(new york( city)?|nyc|brooklyn|manhattan)$/, "atlantic", "coast", "towers", "leafy"],
    ["goldengate", "US", /^(san francisco( bay area)?|sf|berkeley|oakland)$/, "pacific", "hills", "mixed", ""],
    ["hoover", "US", /^(stanford|palo alto)$/, "mediterranean", "hills", "roofs", "palm", "field"],
    ["seattle", "US", /^seattle$/, "northern", "mountain", "towers", "pine"],
    ["chicago", "US", /^chicago$/, "atlantic", "plain", "towers", ""],
    ["boston", "US", /^(boston|cambridge)$/, "atlantic", "coast", "gable", "leafy"],
    ["london", "GB", /^london$/, "atlantic", "plain", "gable", "leafy"],
    ["paris", "FR", /^paris$/, "montreal", "plain", "roofs", "leafy"],
    ["berlin", "DE", /^berlin$/, "montreal", "plain", "gable", "leafy"],
    ["amsterdam", "NL", /^amsterdam$/, "hamilton", "plain", "gable", ""],
    ["tokyo", "JP", /^tokyo$/, "plum", "plain", "towers", ""],
    ["seoul", "KR", /^seoul$/, "plum", "mountain", "towers", "leafy"],
    ["taipei", "TW", /^taipei$/, "tropic", "mountain", "towers", "leafy"],
    ["hongkong", "HK CN", /^hong kong$/, "plum", "hills", "towers", ""],
    ["singapore", "SG", /^singapore$/, "tropic", "plain", "towers", "palm"],
    ["kualalumpur", "MY", /^kuala lumpur$/, "tropic", "hills", "towers", "palm"],
    ["delhi", "IN", /^(new )?delhi$/, "saffron", "plain", "flat", "leafy", "field"],
    ["mumbai", "IN", /^(navi )?mumbai$/, "saffron", "coast", "mixed", "palm"],
    ["bengaluru", "IN", /^(bengaluru|bangalore)$/, "tropic", "plain", "flat", "palm", "field"],
    ["hyderabad", "IN", /^hyderabad$/, "saffron", "hills", "flat", "palm", "field"],
    ["dubai", "AE", /^dubai$/, "desert", "plain", "towers", "palm", "sand"],
    ["cairo", "EG", /^(cairo|new cairo|giza)$/, "desert", "plain", "flat", "palm", "sand"],
    ["nairobi", "KE", /^nairobi$/, "highland", "hills", "towers", "leafy", "field"],
    ["lagos", "NG", /^lagos$/, "highland", "plain", "towers", "palm"],
    ["capetown", "ZA", /^cape town$/, "pacific", "plain", "gable", "leafy"],
    ["sydney", "AU", /^sydney$/, "pacific", "plain", "towers", ""],
    ["rio", "BR", /^rio( de janeiro)?$/, "tropic", "plain", "mixed", "palm"],
    ["mexicocity", "MX", /^(mexico city|ciudad de mexico|cdmx)$/, "andes", "mountain", "flat", "leafy", "field"],
    ["vancouver", "CA", /^vancouver$/, "pacific", "mountain", "towers", "pine"],
    ["calgary", "CA", /^calgary$/, "alpine", "mountain", "towers", "pine", "field"],
    ["ottawa", "CA", /^ottawa$/, "montreal", "hills", "gable", "pine"],
  ];

  const EIGHT = new Set(
    "hackcanada27 delta13 mc14 tn6 vision27 conu11 makeuoft27 illinois27".split(
      " ",
    ),
  );

  function place(e) {
    if (EIGHT.has(e.id)) return { kind: "classic" };
    const city = fold(e.city).split(",")[0];
    const region = String(e.region || "")
      .toUpperCase()
      .trim();
    const given = String(e.country || "").toUpperCase();
    const country =
      given ||
      (/^(ON|QC|BC|AB|MB|SK|NS|NB|NL|PE)$/.test(region)
        ? "CA"
        : US.has(region) && region !== "CA"
          ? "US"
          : "");
    if (e.mode === "Online" || /^(online|virtual|worldwide|global)$/.test(city))
      return { kind: "online" };
    for (const [name, codes, pattern, ...rest] of CITIES)
      if (
        pattern.test(city) &&
        (!country || codes.split(" ").includes(country))
      )
        return { kind: "landmark", name, ...look(...rest) };
    if (
      (country === "CA" || !country) &&
      (/^(toronto|hamilton|montreal)$/.test(city) || /^(ON|QC)$/.test(region))
    )
      return { kind: "classic" };
    const found =
      country === "US"
        ? US.get(region.replace(/^US-/, ""))
        : country === "CA"
          ? CANADA.get(region)
          : WORLD.get(country);
    return { kind: "terrain", ...(found || null), found: Boolean(found) };
  }

  // ---- Extended scenes ----------------------------------------------------

  function heavens(s, c, night) {
    const { rect, dome } = s,
      { rand } = c;
    rect(0, 0, W, H, c.sky);
    for (let y = 30; y < 78; y++)
      for (let x = 0; x < W; x++)
        if (rand(45) < y - 27) rect(x, y, 1, 1, c.haze);
    if (night) {
      for (let i = 0; i < 90; i++)
        rect(rand(W), rand(52), 1, 1, rand(5) ? c.far : c.sun);
      return;
    }
    const x = rand(2) ? 48 + rand(40) : 156 + rand(40),
      y = 28 + rand(14),
      r = 11 + rand(6);
    for (let j = -r; j <= r; j++) {
      const half = Math.round(Math.sqrt(r * r - j * j));
      rect(x - half, y + j, 2 * half + 1, 1, c.sun);
    }
    c.sunX = x;
    for (let i = 5 + rand(9); i > 0; i--) {
      const cx = rand(220),
        cy = 11 + rand(30);
      rect(cx, cy, 8 + rand(30), 1, SNOW);
      rect(cx + 4, cy - 1, rand(9), 1, SNOW);
    }
    for (let i = rand(6), bx = 30 + rand(170); i > 0; i--) {
      const px = bx + rand(30),
        py = 12 + rand(14);
      rect(px, py, 1, 1, c.ink);
      rect(px - 1, py - 1, 1, 1, c.ink);
      rect(px + 1, py - 1, 1, 1, c.ink);
    }
    return dome;
  }

  function terrain(s, c, land, snow) {
    const { rect, slope } = s,
      { rand } = c;
    const ridge = (base, a, b, color) => {
      const p = rand(100),
        q = rand(100);
      for (let x = 0; x < W; x++) {
        const y = Math.round(
          base + a * Math.sin((x + p) / 27) + b * Math.sin((x + q) / 11),
        );
        rect(x, y, 1, 77 - y, color);
      }
    };
    if (land === "mountain") {
      for (let i = 0; i < 4; i++) {
        const x = 10 + i * 68 + rand(30),
          top = 29 + rand(19),
          half = (77 - top) * 1.35;
        slope(x, top, 77, 0, half, c.far);
        for (let y = top; snow && y < top + 7; y++) {
          const w = Math.round(((y - top) / (77 - top)) * half);
          rect(x - w, y, 2 * w + 1, 1, SNOW);
          if (y > top + 3)
            for (let j = x - w; j < x + w; j += 4)
              rect(j + rand(2), y, 2, 1, c.far);
        }
      }
      ridge(67, 3, 2, c.far);
    } else if (land === "mesa") {
      for (let i = 0; i < 4; i++) {
        const x = 12 + i * 66 + rand(30),
          top = 34 + rand(16),
          half = 9 + rand(15);
        slope(x, top, top + 14, half, half + 3, c.far);
        slope(x, top + 14, 77, half + 7, half + 22, c.far);
        rect(x - half - 3, top + 7, 2 * half + 7, 1, c.haze);
      }
      ridge(68, 2, 1, c.far);
    } else if (land === "forest") {
      ridge(61, 6, 2, c.far);
      for (let x = rand(5); x < W; x += 4 + rand(7)) {
        const h = 6 + rand(9);
        slope(x, 66 - h, 68, 0, 3, c.far);
      }
    } else if (land === "plain") {
      ridge(69, 2, 1, c.far);
    } else if (land === "coast") {
      const left = rand(2);
      s.dome(left ? 18 : 222, 77, 52 + rand(25), 17 + rand(10), c.far);
      ridge(72, 1, 1, c.far);
    } else ridge(61, 8, 3, c.far);
  }

  // One row of buildings. `clear` keeps the landmark in the middle readable.
  function street(s, c, style, color, min, vary, clear, lit) {
    const { rect, slope } = s,
      { rand } = c;
    for (let x = -1; x < W; ) {
      const kind = style === "mixed" ? ["towers", "gable", "flat"][rand(3)] : style;
      const w = kind === "towers" ? 5 + rand(10) : 9 + rand(11);
      let h = min + rand(vary) + (kind === "towers" ? 4 + rand(8) : 0);
      if (clear && x + w > 120 - clear && x < 120 + clear) h = 3 + (h >> 2);
      const y = 77 - h,
        mid = x + (w >> 1);
      rect(x, y, w, h + 4, color);
      if (kind === "towers") {
        rect(x + 1, y - 2, rand(w - 1), 2, color);
        if (rand(3) === 1) rect(x + 2, y - 7, 1, 7, color);
      } else if (kind === "gable") {
        slope(mid, y - (w >> 1), y, 0, w >> 1, color);
        if (rand(2)) rect(x + 2, y - (w >> 2) - 3, 2, 4, color);
      } else if (kind === "roofs") {
        if (rand(5) === 0) s.dome(mid, y, w >> 1, w >> 1, color);
        else slope(mid, y - 4, y, (w >> 1) - 3, (w >> 1) + 1, color);
      } else if (kind === "campus") {
        slope(mid, y - 4, y, 0, w >> 1, color);
      } else {
        for (let i = x; i < x + w; i += 3) rect(i, y - 2, 2, 2, color);
        if (rand(3) === 1) rect(x + 2, y - 5, w - 5, 5, color);
      }
      if (lit)
        for (let i = x + 2; i < x + w - 1; i += 3)
          for (let j = y + 3; j < 76; j += 4)
            if (rand(4) === 1) rect(i, j, 1, kind === "flat" ? 2 : 1, c.light);
      x += w + rand(kind === "towers" ? 3 : 5);
    }
  }

  function clockTower(s, c) {
    const x = 92 + c.rand(56),
      top = 36 + c.rand(8);
    s.rect(x - 4, top, 9, 77 - top, c.ink);
    s.rect(x - 6, top + 12, 13, 2, c.ink);
    s.slope(x, top - 11, top, 0, 6, c.ink);
    s.rect(x, top - 15, 1, 5, c.ink);
    s.dome(x, top + 7, 2, 2, c.light);
    s.dome(x, top + 5, 2, 2, c.light);
    for (let y = top + 18; y < 72; y += 7) s.rect(x - 1, y, 3, 4, c.light);
  }

  function planting(s, c, trees) {
    if (!trees) return;
    const { rect, slope, line, dome } = s,
      { rand } = c;
    for (let i = 0; i < 9; i++) {
      // Keep the middle open: trees gather at the edges of the print.
      const x = i % 2 ? rand(68) : 172 + rand(68);
      const h = 9 + rand(11),
        top = 78 - h;
      if (trees === "palm") {
        line(x, 78, x + 2, top, c.ink);
        for (const [dx, dy] of [
          [-7, 3],
          [-6, -2],
          [0, -4],
          [6, -2],
          [7, 3],
        ]) {
          line(x + 2, top, x + 2 + (dx >> 1), top + (dy >> 1) - 1, c.ink);
          line(x + 2 + (dx >> 1), top + (dy >> 1) - 1, x + 2 + dx, top + dy, c.ink);
        }
      } else if (trees === "pine") {
        rect(x, 74, 1, 4, c.ink);
        for (let k = 0; k < 3; k++)
          slope(x, top + k * 4 - 3, top + k * 4 + 3, 0, 3 + k, c.ink);
      } else if (trees === "cactus") {
        rect(x, top, 2, h, c.ink);
        rect(x - 4, top + 5, 4, 2, c.ink);
        rect(x - 4, top + 1, 2, 5, c.ink);
        rect(x + 2, top + 8, 4, 2, c.ink);
        rect(x + 4, top + 4, 2, 5, c.ink);
      } else {
        rect(x, 72, 1, 6, c.ink);
        dome(x, 71, 4 + rand(2), 6 + rand(3), c.ink);
        rect(x - 3, 72, 7, 1, c.ink);
      }
    }
  }

  function ground(s, c, type) {
    const { rect, line } = s,
      { rand } = c;
    rect(0, 77, W, 24, type === "sand" ? c.far : c.mid);
    rect(0, 77, W, 2, c.ink);
    if (type === "field") {
      const x0 = 70 + rand(100);
      for (let x = -200; x < 440; x += 22) line(x0, 74, x, 130, c.far);
      rect(0, 74, W, 3, c.far);
      rect(0, 77, W, 2, c.ink);
      for (let i = 0; i < 120; i++)
        rect(rand(W), 81 + rand(20), 1 + rand(3), 1, rand(3) ? c.ink : c.light);
    } else if (type === "sand") {
      for (const [base, color] of [
        [85, c.mid],
        [93, c.haze],
      ]) {
        const p = rand(200);
        for (let x = 0; x < W; x++) {
          const y = Math.round(base + 3 * Math.sin((x + p) / 31));
          rect(x, y, 1, H - y, color);
        }
      }
      for (let i = 0; i < 150; i++)
        rect(rand(W), 80 + rand(21), 1 + rand(5), 1, rand(2) ? c.mid : c.light);
    } else
      for (let i = 0; i < 420; i++) {
        const x = rand(W),
          y = 79 + rand(22);
        rect(
          x,
          y,
          rand(10),
          1,
          Math.abs(x - c.sunX) < 13
            ? rand(2)
              ? c.sun
              : c.light
            : rand(3)
              ? c.ink
              : c.far,
        );
      }
  }

  function arc(s, x0, y0, x1, y1, lift, color) {
    for (let i = 0; i <= 40; i += 2) {
      const t = i / 40;
      s.rect(
        Math.round(x0 + (x1 - x0) * t),
        Math.round(y0 + (y1 - y0) * t - 4 * lift * t * (1 - t)),
        1,
        1,
        color,
      );
    }
  }

  // Online: one lit globe over homes of many shapes, joined up.
  function online(s, c) {
    const { rect, line } = s,
      { rand } = c;
    heavens(s, c, true);
    const cx = 104 + rand(33),
      cy = 34,
      r = 21,
      turn = rand(30);
    for (let j = -r; j <= r; j++) {
      const half = Math.round(Math.sqrt(r * r - j * j));
      rect(cx - half, cy + j, 2 * half + 1, 1, c.mid);
      rect(cx + half - 2, cy + j, 3, 1, c.far);
      if (j % 7 === 0)
        for (let x = -half; x <= half; x += 2) rect(cx + x, cy + j, 1, 1, c.sun);
      else
        for (let k = 0; k < 4; k++) {
          const a = ((k * 45 + turn - 75) * Math.PI) / 180;
          rect(cx + Math.round(half * Math.sin(a)), cy + j, 1, 1, c.sun);
        }
    }
    s.dome(40, 77, 90, 14, c.far);
    s.dome(205, 77, 80, 19, c.far);
    street(s, c, "mixed", c.ink, 5, 9, 0, true);
    for (const x of [14, 52, 188, 226]) {
      const px = x + rand(9) - 4,
        py = 56 + rand(7);
      arc(s, cx + (x < cx ? -r : r), cy + rand(9), px, py, 12 + rand(9), c.light);
      rect(px - 1, py - 1, 3, 3, c.light);
      line(px, py + 2, px, 70, c.far);
    }
    rect(0, 77, W, 24, c.sky);
    rect(0, 77, W, 1, c.far);
    for (let i = 0; i < 260; i++) {
      const x = rand(W);
      rect(
        x,
        79 + rand(22),
        rand(9),
        1,
        Math.abs(x - cx) < 17 ? (rand(3) ? c.far : c.sun) : rand(4) ? c.ink : c.mid,
      );
    }
  }

  function scene(s, e, spot, rand) {
    let v = spot;
    if (spot.kind === "terrain" && !spot.found) v = ELSEWHERE[rand(4)];
    const colors = spot.kind === "online" ? P.night : P[v.colors];
    const [sky, haze, far, mid, ink, light, sun] = colors;
    const c = { rand, sky, haze, far, mid, ink, light, sun, sunX: -99 };
    if (spot.kind === "online") return online(s, c);
    heavens(s, c);
    terrain(s, c, v.land, v.colors === "alpine" || v.trees === "pine");
    const mark = spot.kind === "landmark";
    // A campus venue gets a college roofline where no landmark speaks for it.
    const style =
      !mark && /universit|college|institut|campus/i.test(e.venue || "")
        ? v.build === "towers" || v.build === "mixed"
          ? "campus"
          : v.build
        : v.build;
    street(s, c, style, c.mid, mark ? 5 : 8, mark ? 12 : 17, mark ? 36 : 0, true);
    if (mark) MARKS[spot.name](s, c);
    else if (style === "campus") clockTower(s, c);
    street(s, c, style, c.ink, 2, mark ? 6 : 9, mark ? 52 : 0, true);
    planting(s, c, v.trees);
    ground(s, c, v.ground);
    if (e.mode === "Hybrid") {
      arc(s, 120, 30, 28, 52, 20, c.ink);
      arc(s, 120, 30, 212, 52, 20, c.ink);
      for (const x of [27, 211]) s.rect(x, 51, 3, 3, c.sun);
    }
  }

  window.paintSkyline = (canvas, event) => {
    const e = event || {};
    const id = String(e.id || e.title || "");
    const key = JSON.stringify([
      id,
      e.city,
      e.region,
      e.country,
      e.mode,
      e.venue,
    ]);
    const spot = place(e);
    canvas.width = W;
    canvas.height = H;
    canvas.setAttribute("aria-hidden", "true");
    canvas.setAttribute(
      "data-scene",
      spot.kind === "landmark" ? spot.name : spot.kind,
    );
    const ctx = canvas.getContext("2d");
    let image = cache.get(key);
    if (image) cache.delete(key);
    else {
      const s = surface(),
        rand = random(id);
      if (spot.kind === "classic") classic(s, e, rand);
      else scene(s, e, spot, rand);
      image = ctx.createImageData(W, H);
      image.data.set(new Uint8ClampedArray(s.buffer));
      if (cache.size >= LIMIT) cache.delete(cache.keys().next().value);
    }
    // Re-inserting keeps the most recently used prints.
    cache.set(key, image);
    ctx.putImageData(image, 0, 0);
    return canvas;
  };
})();
