import { nextPymePartyCheckDigit } from './nextpyme-party-check-digit';

describe('NextPyme Colombian DV', () => {
  it.each(['50', '42', 'CC', 'CE', 'PA'])('omits stale Colombian DV for %s', type => {
    expect(nextPymePartyCheckDigit(type, '8')).toEqual({});
  });
  it.each(['NIT', '31'])('keeps numeric zero for %s', type => {
    expect(nextPymePartyCheckDigit(type, '0')).toEqual({dv: 0});
  });
});

describe('support-document missing DV fallback', () => {
  it.each(['NIT', '31', 'CC', '50'])('sends numeric zero for an absent DV with type %s', type => {
    for (const digit of [undefined, null, '', ' ']) {
      expect(nextPymePartyCheckDigit(type, digit, 0)).toEqual({ dv: 0 });
      expect(nextPymePartyCheckDigit(type, digit)).toEqual({});
    }
  });
  it.each(['0', '3', '8'])('preserves the configured NIT digit %s', digit => {
    expect(nextPymePartyCheckDigit('NIT', digit, 0)).toEqual({ dv: Number(digit) });
  });
  it('does not replace malformed input with a default', () => {
    expect(nextPymePartyCheckDigit('NIT', '88', 0)).toEqual({});
  });
});
