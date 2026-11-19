/**
 * Card grid of the catalog — shared by the server-rendered first page, "Load more" and the All-tab
 * preview rows (4 cards a row, Figma `1532:18549`). With the desktop filter column open
 * (`data-filters="open"` on the `group/catalog` frame) the grid narrows to three columns
 * (Figma `1417:19363`; two just above `lg`, where there is little room left).
 */
export const PEOPLE_GRID_CLASS =
  'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 xl:gap-5 lg:group-data-[filters=open]/catalog:grid-cols-2 xl:group-data-[filters=open]/catalog:grid-cols-3';
