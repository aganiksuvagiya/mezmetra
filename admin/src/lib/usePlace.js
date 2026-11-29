import { useAuth } from '../context/AuthContext.jsx';
import { isTheatre, placeWord } from '../../../shared/venue.js';

/** What the signed-in business calls a place to sit: tables in a restaurant, seats in a theatre. */
export function usePlace() {
  const { vendor } = useAuth();
  const word = placeWord(vendor?.venue_type);
  return { theatre: isTheatre(vendor?.venue_type), word, lower: word.toLowerCase(), words: `${word}s`, lowers: `${word.toLowerCase()}s` };
}
