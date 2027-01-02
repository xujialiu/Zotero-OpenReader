import { describe, expect, it } from 'vitest';
import { createFollowIntents } from '../../src/read-aloud/follow-intent';

describe('split follow choices (#285)', () => {
  it.each([true, false])('uses default %s once and keeps the pane choices through Stop', initial => {
    const primary = {}, secondary = {};
    const reader = { _internalReader: { _primaryView: primary, _secondaryView: secondary, _lastView: primary } };
    const intents = createFollowIntents(() => initial);
    expect(intents.mode(reader)).toBe(initial ? 'A' : 'M');
    intents.set(reader, !initial);
    intents.session(reader, true);
    expect(intents.mode(reader)).toBe(initial ? 'M' : 'A');
    intents.set(reader, true);
    intents.get(reader, primary).automatic = false;
    intents.session(reader, true);
    expect(intents.mode(reader)).toBe('P');
    expect([primary, secondary].filter(v => intents.locate(reader, v))).toEqual([secondary]);
    intents.get(reader, secondary).automatic = false;
    expect(intents.mode(reader)).toBe('M');
    expect([primary, secondary].filter(v => intents.locate(reader, v))).toEqual([primary]);
    intents.session(reader, false);
    intents.session(reader, true);
    expect(intents.mode(reader)).toBe('M');
  });

  it('keeps the surviving pane and carries its choice to the new split and its Reading Mode surface', () => {
    const internal = { _primaryView: {}, _secondaryView: null as object | null, _secondarySDTView: null as object | null };
    const reader = { _internalReader: internal };
    const intents = createFollowIntents();
    intents.session(reader, true);
    intents.set(reader, false);
    internal._secondaryView = {};
    expect(intents.mode(reader)).toBe('M');
    intents.get(reader, internal._secondaryView).automatic = true;
    internal._secondarySDTView = {};
    expect(intents.mode(reader)).toBe('P');
    expect(intents.locate(reader, internal._secondaryView)).toBe(false);
    expect(intents.locate(reader, internal._secondarySDTView)).toBe(true);
    internal._secondaryView = null; internal._secondarySDTView = null;
    expect(intents.mode(reader)).toBe('M');
    internal._secondaryView = {};
    expect(intents.mode(reader)).toBe('M');
  });
});
