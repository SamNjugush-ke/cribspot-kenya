import KENYA_ADMIN_DATA from "./kenya_admin.json";

// frontend/lib/constants.ts

export const AMENITIES = [  
  "Parking",
  "Lift",
  "Balcony",
  "Garden",
  "Gym",
  "Swimming Pool",
  "Backup Generator",
  "Pets Allowed",
  "Own Compound",
  "CCTV",
  "24/7 Security",
  "Chandalier",
  "Wi-Fi",
];

/**
 * U-23: display names for amenity keys. The stored key stays as it is (existing listings and searches keep
 * matching); only the label shown to people is corrected.
 */
const AMENITY_LABELS: Record<string, string> = { Chandalier: "Chandelier" };
export const amenityLabel = (key: string | null | undefined) => (key ? AMENITY_LABELS[key] ?? key : "");

export const BEDROOM_OPTIONS = ["Any", "1", "2", "3", "4", "5+"];

export const PROPERTY_TYPES = [
  "Apartment", "Studio/Bedsitter","Bungalow", "Townhouse", "Mansion", "Hostel","Office", "Shop", 
];

export const KENYA_COUNTIES = [
  "Baringo","Bomet","Bungoma","Busia","Elgeyo-Marakwet","Embu","Garissa","Homa Bay","Isiolo",
  "Kajiado","Kakamega","Kericho","Kiambu","Kilifi","Kirinyaga","Kisii","Kisumu","Kitui","Kwale",
  "Laikipia","Lamu","Machakos","Makueni","Mandera","Marsabit","Meru","Migori","Mombasa","Murang'a",
  "Nairobi","Nakuru","Nandi","Narok","Nyamira","Nyandarua","Nyeri","Samburu","Siaya","Taita-Taveta",
  "Tana River","Tharaka-Nithi","Trans Nzoia","Turkana","Uasin Gishu","Vihiga","Wajir","West Pokot"
];

/**
 * KENYA_ADMIN: all 47 counties, 290 constituencies and 1,450 wards (IEBC structure, W4-B9 / U-4).
 * Source: the `kenya-regions` 2.2.0 dataset (MIT licence, Nicanor Korir; built from the IEBC county /
 * constituency / ward hierarchy), converted into src/lib/kenya_admin.json. Not a runtime dependency.
 * Example: KENYA_ADMIN["Nairobi"].constituencies["Westlands"].wards
 */

export type KenyaAdmin = Record<string, { constituencies: Record<string, { wards: string[] }> }>;
export const KENYA_ADMIN: KenyaAdmin = KENYA_ADMIN_DATA as KenyaAdmin;
