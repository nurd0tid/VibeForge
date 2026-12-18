// Geometry of Design Studio's polygon and star layers, shared by the canvas and the Flutter Builder converter.

/** Corners of a regular polygon or star inscribed in a box, starting at the top center. */
export function shapePoints(kind: 'polygon' | 'star', width: number, height: number, count: number, inner = 0.382): { x: number; y: number }[] {
  const steps = kind === 'star' ? count * 2 : count;
  return Array.from({ length: steps }, (_, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / steps;
    const radius = kind === 'star' && index % 2 ? inner : 1;
    return { x: width / 2 + (Math.cos(angle) * radius * width) / 2, y: height / 2 + (Math.sin(angle) * radius * height) / 2 };
  });
}

/** The corner count a polygon or star layer draws with when it has none set. */
export const defaultPointCount = (kind: 'polygon' | 'star') => (kind === 'star' ? 5 : 3);
