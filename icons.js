// Small line drawings, made for this project. Each is one path on a 24 × 24 grid.
const paths = {
  untap: 'M5 9a8 8 0 1 1-1 6M5 4v5h5',
  upkeep: 'M3 18h18M6 18a6 6 0 0 1 12 0M12 5v3M4.5 9.5l2 2M19.5 9.5l-2 2',
  draw: 'M4 4h10v16H4zM19 6v11M15.5 14l3.5 3.5 3.5-3.5',
  precombat_main: 'M6 3h12v18H6zM10.5 9.5l2-1.5v8',
  begin_combat: 'M4 4l12 12M20 4L8 16M13 19l6-6M5 13l6 6M16 16l4 4M8 16l-4 4',
  declare_attackers: 'M20 4l-10 10M20 4h-4l-8 8M20 4v4l-8 8M5 12l7 7M8.5 15.5L4 20',
  declare_blockers: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  combat_damage: 'M12 2l2.5 6L21 6l-3 5.5 4 4.5-6 .5L14 22l-3.5-5L5 19l1-6-4-3.5 6-1z',
  end_combat: 'M6 21V4h13l-3.5 4.5L19 13H6',
  postcombat_main: 'M6 3h12v18H6zM10 9.8a2 2 0 1 1 3.6 1.2L10 16h4.5',
  end: 'M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10z',
  next: 'M3 12h13M11 6l6 6-6 6M21 5v14',
  hand: 'M9 6h9v14H9zM9 8.5L5 10l3.5 9.5',
  menu: 'M4 6h16M4 12h16M4 18h16',
  person: 'M12 3a4.2 4.2 0 0 1 2.6 7.5L18 21H6l3.4-10.5A4.2 4.2 0 0 1 12 3z',
}

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('icon')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', paths[name])
  svg.append(path)
  return svg
}
