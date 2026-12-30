export interface FollowIntent { automatic: boolean; temporary?: boolean }
export type FollowMode = 'A' | 'P' | 'M';

interface ReaderFollow {
  primary: FollowIntent;
  secondary?: FollowIntent;
  secondaryView?: object;
  lastUsed?: FollowIntent;
  active: boolean;
}

/** PDF, EPUB, snapshot and Reading Mode surfaces share the choice of their logical pane. */
export function createFollowIntents(defaultAutomatic = () => true, waive = (value: any): any => value) {
  const readers = new WeakMap<object, ReaderFollow>();

  function state(reader: any): ReaderFollow {
    let tab = readers.get(reader);
    if (!tab) {
      tab = { primary: { automatic: defaultAutomatic() }, active: false };
      readers.set(reader, tab);
    }
    const raw = reader._internalReader?._secondaryView;
    const secondary = raw ? waive(raw) : undefined;
    if (tab.secondaryView !== secondary) {
      if (tab.lastUsed === tab.secondary) tab.lastUsed = undefined;
      tab.secondaryView = secondary;
      tab.primary.temporary = false;
      tab.secondary = secondary ? { automatic: tab.primary.automatic } : undefined;
    }
    return tab;
  }

  function get(reader: any, view?: any): FollowIntent {
    const tab = state(reader);
    if (tab.secondary && view && (waive(view) === tab.secondaryView ||
        waive(view) === waive(reader._internalReader?._secondarySDTView))) return tab.secondary;
    return tab.primary;
  }

  function mode(reader: any): FollowMode {
    const { primary, secondary } = state(reader);
    if (secondary && secondary.automatic !== primary.automatic) return 'P';
    return primary.automatic ? 'A' : 'M';
  }

  function set(reader: any, automatic: boolean) {
    const { primary, secondary } = state(reader);
    primary.temporary = false;
    primary.automatic = automatic;
    if (secondary) secondary.automatic = automatic;
  }

  function session(reader: any, active: boolean) {
    const tab = state(reader);
    if (active && !tab.active && tab.secondary) set(reader, defaultAutomatic());
    if (!active) tab.primary.temporary = false;
    tab.active = active;
  }

  function browse(reader: any, view: any, playing: boolean) {
    used(reader, view);
    const pane = get(reader, view);
    if (!pane.automatic) return;
    pane.automatic = false;
    pane.temporary = playing && !state(reader).secondary;
  }

  function displayed(reader: any, view: any) {
    const internal = reader._internalReader;
    const surface = waive(view);
    if (surface === waive(internal?._primaryView)) return !internal._primarySDTView;
    if (surface === waive(internal?._secondaryView)) return !internal._secondarySDTView;
    return surface === waive(internal?._primarySDTView) || surface === waive(internal?._secondarySDTView);
  }

  function used(reader: any, view: any) {
    if (displayed(reader, view)) state(reader).lastUsed = get(reader, view);
  }

  function locate(reader: any, view: any) {
    if (!displayed(reader, view)) return false;
    if (mode(reader) !== 'M') return get(reader, view).automatic;
    const recent = state(reader).lastUsed;
    if (recent) return get(reader, view) === recent;
    const internal = reader._internalReader;
    return waive(view) === waive(internal?._lastView ?? internal?._primarySDTView ?? internal?._primaryView);
  }

  return { get, mode, set, session, displayed, used, browse, locate };
}
export type FollowIntents = ReturnType<typeof createFollowIntents>;
