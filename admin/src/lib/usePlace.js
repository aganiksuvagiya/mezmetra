import { useAuth } from '../context/AuthContext.jsx';
import { businessWord, isOffice, isTheatre, placeWord } from '../../../shared/venue.js';

/** What the signed-in business calls a place to order from: tables in a restaurant, seats in a theatre, offices in a building. */
export function usePlace() {
  const { vendor } = useAuth();
  const word = placeWord(vendor?.venue_type);
  return {
    theatre: isTheatre(vendor?.venue_type),
    office: isOffice(vendor?.venue_type),
    business: businessWord(vendor?.venue_type),
    word,
    lower: word.toLowerCase(),
    words: `${word}s`,
    lowers: `${word.toLowerCase()}s`,
  };
}
