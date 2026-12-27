export interface ControlState {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  nitrous: boolean;
  cameraPressed: boolean;
  gmPressed: boolean;
  startMenuPressed: boolean;
  carPrevPressed: boolean;
  carNextPressed: boolean;
  carSelect: number;
  worldPrevPressed: boolean;
  worldNextPressed: boolean;
  anyPressed: boolean;
  gamepadConnected: boolean;
  gamepadInput: boolean;
}

/**
 * 100 % Controller-Steuerung (Gamepad API) + Tastatur-Fallback am Desktop.
 * RT Gas, LT Bremse, L-Stick lenken, A/B Handbremse, Y Kamera,
 * D-Pad Links/Rechts (oder Tasten 1-6) Fahrzeugwechsel,
 * D-Pad Hoch/Runter (oder M) Weltwechsel,
 * LB+RB+LT+RT GM-Menue (nur sandro_walder).
 * Keine Touch-Steuerung, keine Vibration.
 */
export class Controls {
  keys = new Set<string>();
  state: ControlState = {
    throttle: 0, brake: 0, steer: 0, handbrake: false, nitrous: false,
    cameraPressed: false, gmPressed: false, startMenuPressed: false,
    carPrevPressed: false, carNextPressed: false, carSelect: -1,
    worldPrevPressed: false, worldNextPressed: false,
    anyPressed: false, gamepadConnected: false, gamepadInput: false,
  };
  private prevCam = false;
  private prevGm = false;
  private prevStartMenu = false;
  private prevCarPrev = false;
  private prevCarNext = false;
  private prevDigits = [false, false, false, false, false, false, false];
  private prevWorldPrev = false;
  private prevWorldNext = false;
  gmAllowed: boolean;
  onFirstInput: (() => void) | null = null;
  private firstDone = false;
  menuUp = false; menuDown = false; menuLeft = false; menuRight = false; menuConfirm = false; menuBack = false;
  menuTabPrev = false; menuTabNext = false; menuRotateX = 0;
  private prevTabPrev = false; private prevTabNext = false;
  private prevNav = [false, false, false, false, false, false];

  constructor() {
    const q = new URLSearchParams(location.search);
    const player = (q.get("player") || q.get("gm") || "").toLowerCase();
    this.gmAllowed = player === "sandro_walder";
    window.addEventListener("keydown", (e) => {
      this.keys.add(e.code);
      this.first();
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => this.keys.clear());
    window.addEventListener("gamepadconnected", () => this.first());
  }

  private first() {
    if (!this.firstDone) { this.firstDone = true; this.onFirstInput?.(); }
  }

  poll(menuOpen: boolean): ControlState {
    const k = this.keys;
    let throttle = k.has("KeyW") || k.has("ArrowUp") ? 1 : 0;
    let brake = k.has("KeyS") || k.has("ArrowDown") ? 1 : 0;
    let steer = (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0);
    let handbrake = k.has("Space");
    let nitrous = k.has("ShiftLeft") || k.has("ShiftRight") || k.has("KeyN");
    let cam = k.has("KeyC");
    let gm = k.has("KeyG");
    let startMenu = k.has("Tab");
    let carPrev = false;
    let carNext = false;
    let worldPrev = false;
    let worldNext = k.has("KeyM");
    const digits = [k.has("Digit1"), k.has("Digit2"), k.has("Digit3"), k.has("Digit4"), k.has("Digit5"), k.has("Digit6"), k.has("Digit7")];
    let connected = false;
    let tabPrev = !!(this.keys.has("BracketLeft") || this.keys.has("PageUp"));
    let tabNext = !!(this.keys.has("BracketRight") || this.keys.has("PageDown"));
    let rotX = (this.keys.has("KeyE") ? 1 : 0) - (this.keys.has("KeyQ") ? 1 : 0);
    const nav = [
      k.has("ArrowUp") || k.has("KeyW"),
      k.has("ArrowDown") || k.has("KeyS"),
      k.has("ArrowLeft") || k.has("KeyA"),
      k.has("ArrowRight") || k.has("KeyD"),
      k.has("Enter"),
      k.has("Escape") || k.has("Backspace"),
    ];

    let gamepadInput = false;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      connected = true;
      const b = gp.buttons;
      const val = (i: number) => { const v = b[i] ? (typeof b[i].value === "number" ? b[i].value : b[i].pressed ? 1 : 0) : 0; return Number.isFinite(v) ? v : 0; };
      const rt = val(7), lt = val(6);
      if (rt > 0.03) throttle = Math.max(throttle, rt);
      if (lt > 0.03) brake = Math.max(brake, lt);
      const ax = Number.isFinite(gp.axes[0]) ? gp.axes[0] : 0;
      const ay = Number.isFinite(gp.axes[1]) ? gp.axes[1] : 0;
      if (Math.abs(ax) > 0.12) steer = Math.sign(ax) * (Math.abs(ax) - 0.12) / 0.88;
      if (b[0]?.pressed || b[1]?.pressed) handbrake = true;
      if (b[2]?.pressed || b[4]?.pressed) nitrous = true;
      if (b[3]?.pressed) cam = true;
      if (b[9]?.pressed) startMenu = true;
      const combo = !!b[4]?.pressed && !!b[5]?.pressed && lt > 0.6 && rt > 0.6;
      if (combo && this.gmAllowed) gm = true;
      if (ay < -0.5 || b[12]?.pressed) nav[0] = true;
      if (ay > 0.5 || b[13]?.pressed) nav[1] = true;
      if (ax < -0.5 || b[14]?.pressed) nav[2] = true;
      if (ax > 0.5 || b[15]?.pressed) nav[3] = true;
      if (b[0]?.pressed) nav[4] = true;
      if (b[1]?.pressed) nav[5] = true;
      if (menuOpen) {
        if (b[4]?.pressed) tabPrev = true;
        if (b[5]?.pressed) tabNext = true;
        const rx = gp.axes[2] ?? 0;
        if (Math.abs(rx) > 0.14) rotX += rx;
      }
      // Controller D-Pad Shortcuts (when menu closed): Left/Right = Car, Up/Down = World
      if (!menuOpen) {
        if (b[14]?.pressed) carPrev = true;
        if (b[15]?.pressed) carNext = true;
        if (b[12]?.pressed) worldPrev = true;
        if (b[13]?.pressed) worldNext = true;
      }
      if (rt > 0.04 || lt > 0.04 || Math.abs(ax) > 0.12 || Math.abs(ay) > 0.12 || b.some((x) => x.pressed)) {
        gamepadInput = true;
        this.first();
      }
    }
    this.menuTabPrev = tabPrev && !this.prevTabPrev;
    this.menuTabNext = tabNext && !this.prevTabNext;
    this.prevTabPrev = tabPrev;
    this.prevTabNext = tabNext;
    this.menuRotateX = menuOpen ? Math.max(-1, Math.min(1, rotX)) : 0;
    for (let i = 0; i < 6; i++) {
      const edge = nav[i] && !this.prevNav[i];
      if (i === 0) this.menuUp = edge;
      if (i === 1) this.menuDown = edge;
      if (i === 2) this.menuLeft = edge;
      if (i === 3) this.menuRight = edge;
      if (i === 4) this.menuConfirm = edge;
      if (i === 5) this.menuBack = edge;
      this.prevNav[i] = nav[i];
    }

    let carSelect = -1;
    if (!menuOpen) {
      for (let i = 0; i < 6; i++) {
        if (digits[i] && !this.prevDigits[i]) carSelect = i;
      }
    }
    for (let i = 0; i < 6; i++) this.prevDigits[i] = digits[i];

    const s = this.state;
    s.throttle = menuOpen ? 0 : throttle;
    s.brake = menuOpen ? 0 : brake;
    s.steer = menuOpen ? 0 : steer;
    s.handbrake = menuOpen ? false : handbrake;
    s.nitrous = menuOpen ? false : nitrous;
    s.cameraPressed = !menuOpen && cam && !this.prevCam;
    s.gmPressed = gm && !this.prevGm;
    s.carPrevPressed = !menuOpen && carPrev && !this.prevCarPrev;
    s.carNextPressed = !menuOpen && carNext && !this.prevCarNext;
    s.carSelect = carSelect;
    s.worldPrevPressed = !menuOpen && worldPrev && !this.prevWorldPrev;
    s.worldNextPressed = !menuOpen && worldNext && !this.prevWorldNext;
    s.anyPressed = throttle > 0 || brake > 0 || Math.abs(steer) > 0 || handbrake || cam || gm;
    s.gamepadConnected = connected;
    s.gamepadInput = gamepadInput;
    this.prevCam = cam;
    this.prevGm = gm;
    this.prevStartMenu = startMenu;
    this.prevCarPrev = carPrev;
    this.prevCarNext = carNext;
    this.prevWorldPrev = worldPrev;
    this.prevWorldNext = worldNext;
    return s;
  }
}
