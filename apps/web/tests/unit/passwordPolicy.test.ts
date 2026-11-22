import { describe, expect, it } from 'vitest';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PERSON_NAMES_BLOCKLIST,
  SHORT_PERSON_NAMES_3,
  evaluatePasswordPolicy,
  isValidEmailSyntax,
  normalizeAsciiLower,
} from '@/core/security/passwordPolicy';

describe('NEXUS DUO 4-Layer Password Policy (Cross-Platform Parity)', () => {
  it('loads the full shared person names blocklist contract', () => {
    expect(SHORT_PERSON_NAMES_3.size).toBeGreaterThanOrEqual(30);
    expect(PERSON_NAMES_BLOCKLIST.size).toBeGreaterThanOrEqual(3000);
    expect(SHORT_PERSON_NAMES_3.has('ana')).toBe(true);
    expect(PERSON_NAMES_BLOCKLIST.has('wagner')).toBe(true);
    expect(PERSON_NAMES_BLOCKLIST.has('maria')).toBe(true);
  });

  it('accepts strong compliant passwords (8..12 chars, 4 classes, no whitespace, no names)', () => {
    const strong10 = evaluatePasswordPolicy('Xq#7kP9z!R', 'gamer.pro@nexusduo.app');
    expect(strong10.isValid).toBe(true);
    expect(strong10.primaryErrorMessage).toBeNull();
    expect(strong10.strengthScore).toBe(4);

    const strong8 = evaluatePasswordPolicy('Xq#7kP9z', 'gamer.pro@nexusduo.app');
    expect(strong8.isValid).toBe(true);
    expect(strong8.strengthScore).toBe(3);

    const strong12 = evaluatePasswordPolicy('Xq#7kP9z!R2m', 'gamer.pro@nexusduo.app');
    expect(strong12.isValid).toBe(true);
    expect(strong12.strengthScore).toBe(4);
  });

  it('enforces length bounds (8..12) and rejects whitespace', () => {
    const tooShort = evaluatePasswordPolicy('Xq#7kP9');
    expect(tooShort.isValid).toBe(false);
    expect(tooShort.hasValidLength).toBe(false);
    expect(tooShort.primaryErrorMessage).toContain(String(PASSWORD_MIN_LENGTH));

    const tooLong = evaluatePasswordPolicy('Xq#7kP9z!R2m9');
    expect(tooLong.isValid).toBe(false);
    expect(tooLong.hasValidLength).toBe(false);
    expect(tooLong.primaryErrorMessage).toContain(String(PASSWORD_MAX_LENGTH));

    const withSpace = evaluatePasswordPolicy('Xq#7 kP9z!');
    expect(withSpace.isValid).toBe(false);
    expect(withSpace.hasNoWhitespace).toBe(false);
  });

  it('enforces all 4 required character classes (lower, upper, digit, special)', () => {
    expect(evaluatePasswordPolicy('XQ#7KP9Z!R').hasLowercase).toBe(false);
    expect(evaluatePasswordPolicy('xq#7kp9z!r').hasUppercase).toBe(false);
    expect(evaluatePasswordPolicy('Xq#zkPmz!R').hasDigit).toBe(false);
    expect(evaluatePasswordPolicy('Xq97kP9z2R').hasSpecialChar).toBe(false);
  });

  it('Layer 1 & 2: blocks person names even with accents or leetspeak obfuscation', () => {
    // Accent folding ("João" -> "joao")
    expect(normalizeAsciiLower('João')).toBe('joao');
    const accented = evaluatePasswordPolicy('João#99Xz!');
    expect(accented.isValid).toBe(false);
    expect(accented.hasNoPersonName).toBe(false);

    // Leetspeak ("M4r1@")
    const leetspeak = evaluatePasswordPolicy('M4r1@#98Xz');
    expect(leetspeak.isValid).toBe(false);
    expect(leetspeak.hasNoPersonName).toBe(false);
    expect(leetspeak.detectedBlockedTerm).toBe('maria');

    // Leetspeak with 1 as 'l' ("C4r10$")
    const leetCarlos = evaluatePasswordPolicy('C4r10$#9Xz');
    expect(leetCarlos.isValid).toBe(false);
    expect(leetCarlos.hasNoPersonName).toBe(false);
  });

  it('Layer 3: blocks 3-char exact person names and 4+ char embedded dictionary names', () => {
    const shortName = evaluatePasswordPolicy('Ana#9876Xy');
    expect(shortName.isValid).toBe(false);
    expect(shortName.hasNoPersonName).toBe(false);
    expect(shortName.detectedBlockedTerm).toBe('ana');

    const embeddedSurname = evaluatePasswordPolicy('xSilva#98Z');
    expect(embeddedSurname.isValid).toBe(false);
    expect(embeddedSurname.hasNoPersonName).toBe(false);
    expect(embeddedSurname.detectedBlockedTerm).toBe('silva');
  });

  it('Layer 4: blocks passwords containing local-part segments of the user email', () => {
    const emailLeak = evaluatePasswordPolicy('ZyxValk#98', 'valk.cyber@gmail.com');
    expect(emailLeak.isValid).toBe(false);
    expect(emailLeak.hasNoPersonName).toBe(false);
    expect(emailLeak.detectedBlockedTerm).toBe('valk');

    // Same password without matching email should be valid
    const withoutMatchingEmail = evaluatePasswordPolicy(
      'ZyxValk#98',
      'nebula.quest@gmail.com',
    );
    expect(withoutMatchingEmail.isValid).toBe(true);
  });

  it('validates email syntax cleanly', () => {
    expect(isValidEmailSyntax('clara@nexusduo.app')).toBe(true);
    expect(isValidEmailSyntax('invalid-email')).toBe(false);
    expect(isValidEmailSyntax('a@b')).toBe(false);
  });
});
