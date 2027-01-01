// What the page keeps in the browser. Some previews have no storage: then settings last until
// the page is closed.

export function saved(key) {
  try {
    return JSON.parse(localStorage.getItem(key))
  } catch {
    return null
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // See above.
  }
}

/**
 * For this tab alone, and only until it is closed: our seat at an online table, which has to survive
 * that the page is loaded again. Without sessionStorage, the history of the tab keeps it.
 */
export const tabStorage = {
  getItem(key) {
    try {
      return sessionStorage.getItem(key)
    } catch {
      return history.state?.[key] ?? null
    }
  },
  setItem(key, value) {
    try {
      sessionStorage.setItem(key, value)
    } catch {
      history.replaceState({ ...history.state, [key]: value }, '')
    }
  },
  removeItem(key) {
    try {
      sessionStorage.removeItem(key)
    } catch {
      history.replaceState({ ...history.state, [key]: null }, '')
    }
  },
}
