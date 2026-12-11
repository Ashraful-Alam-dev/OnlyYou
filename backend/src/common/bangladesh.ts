// Bangladesh geography for addresses and the location preference (D-022).
// 8 divisions, 64 districts. Keys match the `division` enum in the schema.

export const DIVISIONS = [
  'dhaka',
  'chattogram',
  'rajshahi',
  'khulna',
  'barishal',
  'sylhet',
  'rangpur',
  'mymensingh',
] as const;
export type Division = (typeof DIVISIONS)[number];

export const DISTRICTS: Record<Division, readonly string[]> = {
  dhaka: [
    'Dhaka', 'Faridpur', 'Gazipur', 'Gopalganj', 'Kishoreganj', 'Madaripur', 'Manikganj',
    'Munshiganj', 'Narayanganj', 'Narsingdi', 'Rajbari', 'Shariatpur', 'Tangail',
  ],
  chattogram: [
    'Bandarban', 'Brahmanbaria', 'Chandpur', 'Chattogram', "Cox's Bazar", 'Cumilla', 'Feni',
    'Khagrachhari', 'Lakshmipur', 'Noakhali', 'Rangamati',
  ],
  rajshahi: [
    'Bogura', 'Chapai Nawabganj', 'Joypurhat', 'Naogaon', 'Natore', 'Pabna', 'Rajshahi', 'Sirajganj',
  ],
  khulna: [
    'Bagerhat', 'Chuadanga', 'Jashore', 'Jhenaidah', 'Khulna', 'Kushtia', 'Magura', 'Meherpur',
    'Narail', 'Satkhira',
  ],
  barishal: ['Barguna', 'Barishal', 'Bhola', 'Jhalokati', 'Patuakhali', 'Pirojpur'],
  sylhet: ['Habiganj', 'Moulvibazar', 'Sunamganj', 'Sylhet'],
  rangpur: [
    'Dinajpur', 'Gaibandha', 'Kurigram', 'Lalmonirhat', 'Nilphamari', 'Panchagarh', 'Rangpur',
    'Thakurgaon',
  ],
  mymensingh: ['Jamalpur', 'Mymensingh', 'Netrokona', 'Sherpur'],
};

/** True when `district` belongs to `division` (exact spelling from DISTRICTS). */
export function isDistrictOf(division: Division, district: string): boolean {
  return DISTRICTS[division].includes(district);
}

/**
 * How well two addresses fit, 0..1, used by best match (system_design.md §4.6):
 * same district 1, same division 0.6, different division 0.15, unknown 0.3.
 */
export function locationFit(
  a: { division: Division | null; district: string | null },
  b: { division: Division | null; district: string | null },
): number {
  if (!a.division || !b.division) return 0.3;
  if (a.district && a.district === b.district) return 1;
  if (a.division === b.division) return 0.6;
  return 0.15;
}
