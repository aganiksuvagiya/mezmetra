// The kinds of business MezMitra serves, used by the API and both web apps so that they use the same words.

export const VENUE_TYPES = ['restaurant', 'theatre', 'office'];

export const isTheatre = (venueType) => venueType === 'theatre';

/** A business that serves the offices of a commercial building. Orders work as in a restaurant; they are delivered to the office. */
export const isOffice = (venueType) => venueType === 'office';

/** What a place to order from is called: a table in a restaurant, a seat in a theatre, an office in a building. */
export const placeWord = (venueType) => (isTheatre(venueType) ? 'Seat' : isOffice(venueType) ? 'Office' : 'Table');

/** What the business itself is called in a sentence to a customer. */
export const businessWord = (venueType) => (isTheatre(venueType) ? 'theatre' : isOffice(venueType) ? 'canteen' : 'restaurant');

// --- Offices -------------------------------------------------------------------------------------------------------------------
// A building with one wing numbers its offices 101, 102 … 1201; one with several puts the wing first: A-101, B-101.

export const ONLY_WING = 'Main wing'; // the wing of a building that has just one

/** The number of the n-th office of a floor (floor 0 is the ground floor: G01). */
export const officeNumber = (wing, floor, n) => `${wing ? `${wing}-` : ''}${floor === 0 ? 'G' : floor}${String(n).padStart(2, '0')}`;

/** The floor an office number is on: "A-1201" -> "12", "G03" -> "G"; empty for a name without that shape. */
export const floorOf = (number) => {
  const found = /(?:^|[-\s])(?:(G)(\d{2})|(\d{1,2})(\d{2}))$/i.exec(String(number).trim());
  return found ? (found[1] ? 'G' : found[3]) : '';
};
