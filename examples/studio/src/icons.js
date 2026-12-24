// 24x24 line icons, one path each, keyed by action id.
const ICONS = {
  undo: 'M9 5L4 10l5 5M4 10h10a5 5 0 010 10h-3', redo: 'M15 5l5 5-5 5M20 10H10a5 5 0 000 10h3', new: 'M6 3h8l5 5v13H6zM14 3v5h5M12 12v6M9 15h6',
  open: 'M3 6h6l2 3h10v11H3zM3 12h18', save: 'M12 3v11M7 10l5 5 5-5M4 20h16', play: 'M7 4l13 8-13 8z', stop_show: 'M6 6l12 12M18 6L6 18',
  prev_step: 'M15 5l-7 7 7 7', next_step: 'M9 5l7 7-7 7', t_select: 'M6 3l13 9-6 1 4 7-3 1-3-7-5 4z', t_wire: 'M4 18h7V6h9M4 18m-2 0a2 2 0 104 0 2 2 0 10-4 0M20 6m-2 0a2 2 0 104 0 2 2 0 10-4 0',
  simulate: 'M13 2L5 14h6l-1 8 9-13h-7z', edit_text: 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4', done_text: 'M4 13l5 5L20 6', rotate: 'M20 12a8 8 0 11-3-6M20 3v5h-5',
  delete: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6', duplicate: 'M8 8h12v12H8zM16 8V4H4v12h4', animate: 'M12 3l2.5 6 6.5.5-5 4 1.700 6.500L12 16.500 6.300 20 8 13.500l-5-4L9.500 9z',
  to_front: 'M9 9h11v11H9zM4 15V4h11', to_back: 'M4 4h11v11H4zM20 9v11H9', to_layout: 'M3 4h18v16H3zM3 12h18M7 7v2M11 7v2M15 7v2M8 15v2M13 15v2', next_page: 'M4 5h11v14H4zM18 8l3 4-3 4',
  prev_page: 'M9 5h11v14H9zM6 8l-3 4 3 4', add_page: 'M4 5h16v14H4zM12 9v6M9 12h6', dup_page: 'M7 8h13v11H7zM4 15V5h13', del_page: 'M4 5h16v14H4zM9 12h6',
  export_terminals: 'M4 4h16v9H4zM4 8.500h16M10 4v9M12 15v6M9 18l3 3 3-3', export_netlist: 'M4 5h10M4 10h7M4 15h10M4 20h6M17 12v8M14 17l3 3 3-3', export_svg: 'M4 4h16v12H4zM4 13l5-4 4 3 3-2 4 3M12 18v4M10 20l2 2 2-2',
  zoom_in: 'M10 4a6 6 0 100 12 6 6 0 000-12M15 15l6 6M10 7v6M7 10h6', zoom_out: 'M10 4a6 6 0 100 12 6 6 0 000-12M15 15l6 6M7 10h6', zoom_fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  open_library: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM16.500 13v7M13 16.500h7', open_props: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4', open_pages: 'M3 7h8v10H3zM13 7h8v10h-8z', open_terminals: 'M4 5h16v14H4zM4 10h16M4 14.500h16M10 5v14',
  bridge: 'M7 20V9a2 2 0 012-2h6a2 2 0 012 2v11M4 20h6M14 20h6', assign_cables: 'M3 8h6M3 12h6M3 16h6M9 5h5v14H9zM14 12h3a4 4 0 004-4V4',
  __menu__: 'M5 12h.01M12 12h.01M19 12h.01',
};
const icon = id => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[id] || 'M5 5h14v14H5z'}"${id === '__menu__' ? ' stroke-width="4"' : ''}/></svg>`;
