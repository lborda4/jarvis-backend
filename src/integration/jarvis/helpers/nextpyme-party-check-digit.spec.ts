import { nextPymePartyCheckDigit } from './nextpyme-party-check-digit';

describe('NextPyme Colombian DV', () => {
  it.each(['50', '42', 'CC', 'CE', 'PA'])('omits stale Colombian DV for %s', type => {
    expect(nextPymePartyCheckDigit(type, '8')).toEqual({});
  });
  it.each(['NIT', '31'])('keeps numeric zero for %s', type => {
    expect(nextPymePartyCheckDigit(type, '0')).toEqual({dv: 0});
  });
});

describe('missing DV is never replaced with zero', () => {
  it.each(['NIT', '31', 'CC', '50'])('omits absent DV for %s', type => {
    for (const digit of [undefined, null, '', ' ']) {
      expect(nextPymePartyCheckDigit(type, digit)).toEqual({});
    }
  });
});
