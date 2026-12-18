/**
 * Where to click a menu item, once the opening menu has stopped moving. A menu slides and grows into place, so on a
 * busy machine a point read after a fixed pause can still be a few pixels off and land on the item above.
 */
export async function menuItemPoint(driver, label, { starts = false } = {}) {
  const point = await driver.evaluate(`new Promise((resolve) => {
    const label = ${JSON.stringify(label)}, started = performance.now();
    let last = '', same = 0;
    const look = () => {
      const item = [...document.querySelectorAll('[role^="menuitem"]')].find((entry) => ${starts ? 'entry.textContent.trim().startsWith(label)' : 'entry.textContent.trim() === label'});
      const box = item?.getBoundingClientRect();
      const now = box ? [box.x, box.y, box.width, box.height].join() : '';
      const moving = item?.closest('[role="menu"]')?.getAnimations().some((each) => each.playState !== 'finished');
      same = now && now === last && !moving ? same + 1 : 0;
      last = now;
      if (same >= 3) resolve({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      else if (performance.now() - started > 10000) resolve(null);
      else requestAnimationFrame(look);
    };
    look();
  })`);
  if (!point) throw new Error(`The menu item "${label}" did not come to rest.`);
  return point;
}
