const artwork = {
  board:
    '<svg fill="none" stroke="currentColor" stroke-width="1.6" viewbox="0 0 20 20"><rect height="13" rx="1.2" width="4" x="3" y="3.5"></rect><rect height="9" rx="1.2" width="4" x="8.5" y="3.5"></rect><rect height="6" rx="1.2" width="3" x="14" y="3.5"></rect></svg>',
  publishing:
    '<svg fill="none" stroke="currentColor" stroke-width="1.6" viewbox="0 0 20 20"><rect height="12" rx="2" width="14" x="3" y="4"></rect><path d="M3 8h14M7 4v4"></path></svg>',
  copy: '<svg fill="none" stroke="currentColor" stroke-width="1.6" viewbox="0 0 20 20"><rect height="9.5" rx="2" width="9.5" x="7" y="7"></rect><path d="M13 7V5a1.5 1.5 0 0 0-1.5-1.5h-6A1.5 1.5 0 0 0 4 5v6.5A1.5 1.5 0 0 0 5.5 13H7"></path></svg>',
  edit: '<svg fill="none" stroke="currentColor" stroke-width="1.6" viewbox="0 0 20 20"><path d="m7 6-4 4 4 4M13 6l4 4-4 4"></path></svg>',
  open: '<svg fill="none" stroke="currentColor" stroke-width="1.6" viewbox="0 0 20 20"><path d="M11 4h5v5M16 4l-7 7M14 12v3.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h3.5"></path></svg>',
  close:
    '<svg fill="none" stroke="currentColor" stroke-width="1.8" viewbox="0 0 20 20"><path d="m5 5 10 10M15 5 5 15"></path></svg>',
  search:
    '<svg fill="none" height="15" stroke="currentColor" stroke-width="1.8" viewbox="0 0 20 20" width="15"><circle cx="9" cy="9" r="5.5"></circle><path d="m13.5 13.5 3.5 3.5"></path></svg>',
  add: '<svg fill="none" stroke="currentColor" stroke-width="2" viewbox="0 0 20 20"><path d="M10 4v12M4 10h12"></path></svg>',
  collapse:
    '<svg fill="none" stroke="currentColor" stroke-width="1.6" viewbox="0 0 20 20"><rect height="13" rx="2" width="14" x="3" y="3.5"></rect><path d="M8 3.5v13"></path></svg>',
  theme:
    '<svg class="moon" fill="none" stroke="currentColor" stroke-width="1.6" viewbox="0 0 20 20"><path d="M16 12.5A6.5 6.5 0 0 1 7.5 4a6.5 6.5 0 1 0 8.5 8.5Z"></path></svg>',
  ssot:
    '<svg fill="none" stroke="currentColor" stroke-width="1.6" viewbox="0 0 20 20"><ellipse cx="10" cy="5.5" rx="6" ry="2.3"></ellipse><path d="M4 5.5v9c0 1.27 2.69 2.3 6 2.3s6-1.03 6-2.3v-9M4 10c0 1.27 2.69 2.3 6 2.3s6-1.03 6-2.3"></path></svg>',
  refresh:
    '<svg fill="none" stroke="currentColor" stroke-width="1.6" viewbox="0 0 20 20"><path d="M16 10a6 6 0 1 1-1.6-4.1M16 4v3.8h-3.8"></path></svg>',
  folder:
    '<svg fill="none" stroke="currentColor" stroke-width="1.6" viewbox="0 0 20 20"><path d="M3 6.2A1.7 1.7 0 0 1 4.7 4.5h3.4l1.6 1.8h5.6A1.7 1.7 0 0 1 17 8v6.3a1.7 1.7 0 0 1-1.7 1.7H4.7A1.7 1.7 0 0 1 3 14.3V6.2Z"></path></svg>',
};
export function icon(key) {
  const t = document.createElement("template");
  t.innerHTML = artwork[key] || artwork.board;
  const n = t.content.firstElementChild;
  n.setAttribute("aria-hidden", "true");
  return n;
}
