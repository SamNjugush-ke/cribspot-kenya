// backend/src/modules/properties/listingQuality.groups.ts — the unit-type groups (A-46, H-027). The bedroom
// figures here are the DEFAULTS of the platform settings (W5b, SC-21: listings.bedrooms.*); the rules read the
// current settings. The table is compared with frontend/src/lib/listingRules.ts by test/listingQuality.test.ts.
/* UNIT_TYPE_GROUPS:BEGIN */
export const UNIT_TYPE_GROUPS = {
  "RESIDENTIAL": { "bedroomsMin": 1, "bedroomsMax": 10, "types": ["Apartment", "Bungalow", "Townhouse", "Mansion"] },
  "SINGLE_ROOM": { "bedroomsMin": 0, "bedroomsMax": 1, "types": ["Bedsitter", "Studio", "Studio/Bedsitter", "Hostel"] },
  "COMMERCIAL": { "bedroomsMin": 0, "bedroomsMax": 0, "types": ["Shop", "Office", "Warehouse"] }
} as const;
/* UNIT_TYPE_GROUPS:END */
