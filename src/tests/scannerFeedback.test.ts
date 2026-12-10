// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isHapticsSupported,
  loadScannerHapticsEnabled,
  loadScannerMuted,
  playScanBeep,
  primeScannerAudio,
  resetScannerAudioForTests,
  saveScannerHapticsEnabled,
  saveScannerMuted,
  triggerScanHaptics,
} from '../lib/scannerAudio';

describe('scannerAudio & haptics feedback helpers', () => {
  let resumeSpy: ReturnType<typeof vi.fn>;
  let createOscillatorSpy: ReturnType<typeof vi.fn>;
  let setFrequencySpy: ReturnType<typeof vi.fn>;
  let oscStartSpy: ReturnType<typeof vi.fn>;
  let oscStopSpy: ReturnType<typeof vi.fn>;
  let oscTypeValues: string[];

  beforeEach(() => {
    window.localStorage.clear();
    resetScannerAudioForTests();
    oscTypeValues = [];
    resumeSpy = vi.fn(async () => {});
    setFrequencySpy = vi.fn();
    oscStartSpy = vi.fn();
    oscStopSpy = vi.fn();

    createOscillatorSpy = vi.fn(() => {
      const osc = {
        _type: 'sine',
        set type(val: string) {
          this._type = val;
          oscTypeValues.push(val);
        },
        get type() {
          return this._type;
        },
        frequency: {
          setValueAtTime: setFrequencySpy,
        },
        connect: vi.fn(),
        start: oscStartSpy,
        stop: oscStopSpy,
      };
      return osc;
    });

    class MockAudioContext {
      state = 'suspended';
      currentTime = 1.0;
      destination = {};
      resume = resumeSpy;
      createOscillator = createOscillatorSpy;
      createGain = vi.fn(() => ({
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }));
    }

    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: MockAudioContext,
    });
  });

  it('persists sound mute and haptics enabled independently in localStorage', () => {
    expect(loadScannerMuted()).toBe(false);
    expect(loadScannerHapticsEnabled()).toBe(true);

    saveScannerMuted(true);
    expect(loadScannerMuted()).toBe(true);
    expect(loadScannerHapticsEnabled()).toBe(true);

    saveScannerHapticsEnabled(false);
    expect(loadScannerMuted()).toBe(true);
    expect(loadScannerHapticsEnabled()).toBe(false);
  });

  it('primes suspended AudioContext and plays rising success vs descending error tones', () => {
    primeScannerAudio();
    expect(resumeSpy).toHaveBeenCalledTimes(1);

    playScanBeep('success');
    expect(createOscillatorSpy).toHaveBeenCalledTimes(1);
    expect(oscTypeValues[0]).toBe('sine');
    expect(setFrequencySpy).toHaveBeenNthCalledWith(1, 1180, 1.0);
    expect(setFrequencySpy).toHaveBeenNthCalledWith(2, 1560, 1.055);
    expect(oscStartSpy).toHaveBeenCalledWith(1.0);
    expect(oscStopSpy.mock.calls[0][0]).toBeCloseTo(1.14, 5);

    playScanBeep('error');
    expect(createOscillatorSpy).toHaveBeenCalledTimes(2);
    expect(oscTypeValues[1]).toBe('triangle');
    expect(setFrequencySpy).toHaveBeenNthCalledWith(3, 340, 1.0);
    expect(setFrequencySpy).toHaveBeenNthCalledWith(4, 240, 1.11);
    expect(oscStopSpy.mock.calls[1][0]).toBeCloseTo(1.24, 5);
  });

  it('triggers distinct navigator.vibrate patterns for success vs error and no-ops safely when unsupported', () => {
    const vibrateMock = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: vibrateMock,
    });

    expect(isHapticsSupported()).toBe(true);
    expect(triggerScanHaptics('success')).toBe(true);
    expect(vibrateMock).toHaveBeenLastCalledWith(45);

    expect(triggerScanHaptics('error')).toBe(true);
    expect(vibrateMock).toHaveBeenLastCalledWith([70, 50, 70]);

    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    expect(isHapticsSupported()).toBe(false);
    expect(triggerScanHaptics('success')).toBe(false);
  });
});
