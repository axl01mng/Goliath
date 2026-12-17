import { describe, expect, it } from "vitest";
import type { Annotation } from "../../state/types";
import { anchorPoints, angleDelta, arcPoints, bearing, CM, fromLocal, guideAt, headUp, magnetAngle, MM, nearestAnchor, settle, tilt, toLocal, twoFingers, type Instrument, type InstrumentKind } from "./instruments";

const make = (kind: InstrumentKind, patch: Partial<Instrument> = {}): Instrument => ({ kind, tabId: "t", pageId: "p", x: 100, y: 200, angle: 0, size: 10 * CM, ...patch });
const gap = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("instruments : tracé guidé", () => {
  it("la règle donne un trait droit, au millimètre", () => {
    const ruler = make("ruler", { angle: 30 });
    // Départ et arrivée à main levée, à côté du bord gradué.
    const from = fromLocal(ruler, { x: 2 * CM + 0.8, y: -3 });
    const to = fromLocal(ruler, { x: 7 * CM - 0.9, y: 5 });
    const guide = guideAt([ruler], from, 8)!;
    const path = guide.path(from, to);
    expect(path).toHaveLength(2);
    expect(gap(path[0], path[1])).toBeCloseTo(5 * CM, 6);
    expect(bearing(path[0], path[1])).toBeCloseTo(30, 6);
    expect(guide.describe(from, to, ",")).toBe("5,0 cm");
    expect(guide.describe(from, from, ",")).toBe("2,0 cm");
  });

  it("ne dépasse pas du bord et n'attire pas de loin", () => {
    const ruler = make("ruler");
    const guide = guideAt([ruler], { x: 110, y: 203 }, 8)!;
    const end = guide.project({ x: 5000, y: 200 });
    expect(end.x).toBeLessThanOrEqual(100 + 10.5 * CM + 1e-6);
    expect(guideAt([ruler], { x: 150, y: 180 }, 8)).toBeNull();
    expect(guideAt([ruler], { x: 150, y: 215 }, 8)).toBeNull();
    // L'autre bord long se trace aussi.
    expect(guideAt([ruler], { x: 150, y: 200 + 2.4 * CM + 2 }, 8)!.project({ x: 150, y: 0 }).y).toBeCloseTo(200 + 2.4 * CM);
  });

  it("l'équerre donne un angle droit", () => {
    const square = make("square", { angle: 17 });
    const horizontal = guideAt([square], fromLocal(square, { x: 90, y: 2 }), 8)!.path(square, fromLocal(square, { x: 200, y: 0 }));
    const vertical = guideAt([square], fromLocal(square, { x: -2, y: -60 }), 8)!.path(square, fromLocal(square, { x: 0, y: -100 }));
    const angle = Math.abs(bearing(horizontal[0], horizontal[1]) - bearing(vertical[0], vertical[1]));
    expect(angle).toBeCloseTo(90, 6);
  });

  it("le rapporteur marque au degré près et trace un arc", () => {
    const protractor = make("protractor", { x: 300, y: 300, size: 5 * CM });
    const near = (a: number, r = 5 * CM + 4) => ({ x: 300 + r * Math.cos((a * Math.PI) / 180), y: 300 - r * Math.sin((a * Math.PI) / 180) });
    const guide = guideAt([protractor], near(37.3), 8)!;
    expect(guide.describe(near(37.3), near(37.3), ",")).toBe("37° · 143°");
    expect(bearing({ x: 300, y: 300 }, guide.project(near(37.3)))).toBeCloseTo(-37, 6);
    const arc = guide.path(near(20), near(80.2));
    expect(guide.describe(near(20), near(80.2), ",")).toBe("60°");
    for (const p of arc) expect(gap(p, protractor)).toBeCloseTo(5 * CM, 6);
    expect(gap(arc[0], guide.project(near(20)))).toBeLessThan(1e-9);
    expect(gap(arc[arc.length - 1], guide.project(near(80)))).toBeLessThan(1e-9);
    // L'arc peut partir du coin, à 0°.
    expect(guideAt([protractor], near(0.2), 8)!.describe(near(0.2), near(50), ",")).toBe("50°");
    // Avec l'outil ligne, seul le bord droit guide.
    expect(guideAt([protractor], near(90), 8, { straightOnly: true })).toBeNull();
  });

  it("un appui laisse un petit trait de repère, centré sur la graduation", () => {
    const ruler = make("ruler", { angle: 90 });
    const at = fromLocal(ruler, { x: 3 * CM + 1, y: 2 });
    const mark = guideAt([ruler], at, 8)!.path(at, at);
    expect(mark).toHaveLength(3);
    expect(gap(mark[1], fromLocal(ruler, { x: 3 * CM, y: 0 }))).toBeLessThan(1e-9);
    expect(gap(mark[0], mark[2])).toBeCloseTo(3 * MM, 6);
    expect(Math.abs(angleDelta(bearing(mark[0], mark[2]), 90))).toBeCloseTo(90, 6);
    const protractor = make("protractor");
    const top = { x: 100, y: 200 - protractor.size };
    const radial = guideAt([protractor], top, 8)!.path(top, top);
    expect(radial[0].x).toBeCloseTo(100, 6);
    expect(gap(radial[0], radial[2])).toBeCloseTo(3 * MM, 6);
  });

  it("le trait s'arrête exactement sur un point déjà tracé", () => {
    const ruler = make("ruler");
    // Point à 7,07 cm, entre deux graduations.
    const target = { x: 100 + 7.07 * CM, y: 200 };
    const guide = guideAt([ruler], { x: 101, y: 201 }, 8, { anchors: [target, { x: 150, y: 230 }] })!;
    expect(gap(guide.path({ x: 101, y: 201 }, { x: target.x + 3, y: 190 })[1], target)).toBeLessThan(1e-9);
    expect(guide.path({ x: 101, y: 201 }, { x: 100 + 6 * CM, y: 190 })[1].x).toBeCloseTo(100 + 6 * CM, 6);
  });

  it("le compas trace un cercle fermé", () => {
    const circle = arcPoints({ x: 10, y: 20 }, 50, 35, 360);
    expect(gap(circle[0], circle[circle.length - 1])).toBeLessThan(1e-9);
    for (const p of circle) expect(gap(p, { x: 10, y: 20 })).toBeCloseTo(50, 9);
  });
});

describe("instruments : déplacements", () => {
  it("attire les angles remarquables", () => {
    expect(magnetAngle(43.6)).toBe(45);
    expect(magnetAngle(-88.5)).toBe(-90);
    expect(magnetAngle(37.2)).toBe(37);
    // Un point déjà tracé l'emporte sur les angles ronds.
    const far = { x: 200, y: 200 * Math.tan((44.2 * Math.PI) / 180) };
    expect(magnetAngle(44.8, { x: 0, y: 0 }, [far], 6)).toBeCloseTo(44.2, 6);
    expect(magnetAngle(40.1, { x: 0, y: 0 }, [far], 6)).toBe(40);
    expect(tilt(-30)).toBe(30);
    expect(tilt(30)).toBe(150);
    expect(tilt(360)).toBe(0);
  });

  it("l'équerre se colle à la règle et glisse le long", () => {
    const ruler = make("ruler", { angle: 20, size: 15 * CM });
    // Posée au-dessus de la règle, un peu de travers et à 5 points du bord.
    const loose = { ...make("square", { angle: 22.5, size: 8 * CM }), ...fromLocal(ruler, { x: 60, y: -5 }) };
    const snapped = settle(loose, [ruler], [], 8);
    expect(snapped.angle).toBeCloseTo(20, 6);
    expect(toLocal(ruler, snapped).y).toBeCloseTo(0, 6);
    expect(toLocal(ruler, snapped).x).toBeCloseTo(60, 0);
    // Trop loin, ou trop incliné : elle reste libre.
    const far = { ...loose, ...fromLocal(ruler, { x: 60, y: -30 }) };
    expect(settle(far, [ruler], [], 8)).toBe(far);
    const skew = { ...loose, angle: 40 };
    expect(settle(skew, [ruler], [], 8)).toBe(skew);
    // Posée sur la règle (du même côté du bord) : ce n'est pas un contact.
    const over = { ...make("ruler", { angle: 20, size: 8 * CM }), ...fromLocal(ruler, { x: 60, y: 3 }) };
    expect(settle(over, [ruler], [], 8)).toBe(over);
    // Perpendiculaire passant par un point : l'équerre glisse sur la règle jusqu'à lui.
    const point = fromLocal(ruler, { x: 64, y: -90 });
    const through = settle(loose, [ruler], [point], 8);
    expect(toLocal(ruler, through).y).toBeCloseTo(0, 6);
    expect(toLocal(through, point).x).toBeCloseTo(0, 6);
  });

  it("la tête du compas reste au-dessus", () => {
    const compass = make("compass", { angle: 180 });
    expect(headUp(compass).flip).toBe(true);
    expect(headUp({ ...compass, angle: 0, flip: true }).flip).toBe(false);
    // Page pivotée : c'est ce que voit le lecteur qui compte.
    expect(headUp({ ...compass, angle: -90 }, 90)).not.toHaveProperty("flip");
    expect(headUp(make("ruler", { angle: 180 }))).not.toHaveProperty("flip");
  });

  it("suit deux doigts", () => {
    const ruler = make("ruler", { x: 0, y: 0 });
    const turned = twoFingers(ruler, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 50 }, { x: 50, y: 150 });
    expect(turned).toMatchObject({ x: 50, y: 50, angle: 90 });
  });

  it("se pose sur l'extrémité d'un tracé", () => {
    const base = { id: "a", pageId: "p", createdAt: 0, modifiedAt: 0, color: "#000", width: 1, opacity: 1 };
    const list = [
      { ...base, type: "ink", paths: [[{ x: 1, y: 2 }, { x: 9, y: 9 }]] },
      { ...base, type: "line", from: { x: 50, y: 50 }, to: { x: 90, y: 50 } },
      { ...base, pageId: "autre", type: "line", from: { x: 88, y: 50 }, to: { x: 0, y: 0 } },
    ] as unknown as Annotation[];
    const anchors = anchorPoints(list, "p");
    expect(anchors).toHaveLength(4);
    expect(nearestAnchor(anchors, { x: 87, y: 52 }, 6)).toEqual({ x: 90, y: 50 });
    expect(nearestAnchor(anchors, { x: 70, y: 50 }, 6)).toBeNull();
  });

  it("trouve les croisements des arcs : triangle équilatéral et médiatrice au compas", () => {
    const base = { id: "a", pageId: "p", createdAt: 0, modifiedAt: 0, color: "#000", width: 1, opacity: 1, type: "ink" };
    const [a, b] = [{ x: 100, y: 300 }, { x: 100 + 5 * CM, y: 300 }];
    const ink = (...paths: { x: number; y: number }[][]) => paths.map((path) => ({ ...base, paths: [path] })) as unknown as Annotation[];
    const apex = { x: 100 + 2.5 * CM, y: 300 - 2.5 * Math.sqrt(3) * CM };
    const arcs = ink([a, b], arcPoints(a, 5 * CM, -80, 40), arcPoints(b, 5 * CM, -140, 40));
    expect(nearestAnchor(anchorPoints(arcs, "p"), apex, 0.05)).not.toBeNull();
    // Le croisement du dessous n'est pas dessiné : il n'attire pas.
    expect(nearestAnchor(anchorPoints(arcs, "p"), { x: apex.x, y: 600 - apex.y }, 5)).toBeNull();
    // Deux cercles entiers : la droite de leurs croisements coupe le segment en son milieu.
    const circles = anchorPoints(ink([a, b], arcPoints(a, 4 * CM, 12, 360), arcPoints(b, 4 * CM, 55, 360)), "p");
    const [up, down] = [-1, 1].map((k) => nearestAnchor(circles, { x: apex.x, y: 300 + k * Math.sqrt(16 - 6.25) * CM }, 0.05)!);
    expect(nearestAnchor(anchorPoints(ink([a, b], [up, down]), "p"), { x: apex.x, y: 300 }, 0.05)).not.toBeNull();
    // Une écriture à la main ne crée aucun croisement.
    const scribble = Array.from({ length: 40 }, (_, k) => ({ x: 100 + k * 4, y: 300 + 9 * Math.sin(k) }));
    expect(anchorPoints(ink([a, b], scribble), "p")).toHaveLength(2);
    // Une petite croix dessinée à la main marque un point : le croisement de ses branches.
    const cross = ink(
      [{ x: 20, y: 20 }, { x: 24.8, y: 25.1 }, { x: 30, y: 30 }],
      [{ x: 30, y: 20 }, { x: 20, y: 30 }],
    );
    expect(nearestAnchor(anchorPoints(cross, "p"), { x: 25, y: 25 }, 0.5)).not.toBeNull();
  });
});
