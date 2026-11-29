// The kinds of business MezMitra serves, used by the API and both web apps so that they use the same words.

export const VENUE_TYPES = ['restaurant', 'theatre'];

export const isTheatre = (venueType) => venueType === 'theatre';

/** What a place to sit is called: a table in a restaurant, a seat in a theatre. */
export const placeWord = (venueType) => (isTheatre(venueType) ? 'Seat' : 'Table');
