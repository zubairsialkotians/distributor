import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, TextInput, View, Dimensions } from 'react-native';

/*
  Keeps inputs and buttons out from under the on-screen keyboard.

  Android runs edge-to-edge, so the window does not shrink when the keyboard opens
  (and KeyboardAvoidingView did nothing there). Instead, a container measures how
  much of it the keyboard covers and pads its bottom by that much. Measuring (not
  just taking the keyboard height) also stays right where the window does resize,
  e.g. some Android modal windows: there the overlap is simply 0.

  Then the focused input is scrolled into view inside the nearest keyboard-aware
  ScrollView / FlatList.
*/

const isWeb = Platform.OS === 'web';
const SHOW = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
const HIDE = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

// Top of the keyboard in screen coordinates while it is open, else null
export function useKeyboardTop() {
  const [top, setTop] = useState(null);
  useEffect(() => {
    if (isWeb) return undefined;
    const show = Keyboard.addListener(SHOW, (e) => {
      const c = e?.endCoordinates || {};
      const screenH = Dimensions.get('screen').height;
      setTop(c.screenY > 0 ? c.screenY : screenH - (c.height || 0));
    });
    const hide = Keyboard.addListener(HIDE, () => setTop(null));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return top;
}

// Modals currently lifting themselves: the screen behind them must not also scroll
let openModals = 0;

const RevealContext = createContext(() => {});
// Inputs call this on focus so a field tapped while the keyboard is already open is shown too
export const useRevealFocused = () => useContext(RevealContext);

/*
  A View that pads its bottom by however much the keyboard covers it.
  scrollRef: the ScrollView / FlatList inside it whose focused input should be revealed.
*/
export function KeyboardSafeView({ style, children, scrollRef, scrollY, modal, ...rest }) {
  const viewRef = useRef(null);
  const kbTop = useKeyboardTop();
  const [pad, setPad] = useState(0);

  useEffect(() => {
    if (!modal) return undefined;
    openModals += 1;
    return () => { openModals -= 1; };
  }, [modal]);

  const reveal = useCallback(() => {
    if (isWeb || !scrollRef?.current) return;
    if (!modal && openModals > 0) return;
    // After the padding has been laid out
    setTimeout(() => {
      const input = TextInput.State.currentlyFocusedInput?.();
      const list = scrollRef.current;
      if (!input?.measureInWindow || !list) return;
      const node = list.getNativeScrollRef ? list.getNativeScrollRef() : list;
      if (!node?.measureInWindow) return;
      node.measureInWindow((sx, sy, sw, sh) => {
        input.measureInWindow((ix, iy, iw, ih) => {
          if (!sh || (!iw && !ih)) return;
          const visTop = sy + 8;
          const visBottom = sy + sh - 16;
          let d = 0;
          if (iy + ih > visBottom) d = iy + ih - visBottom;
          else if (iy < visTop) d = iy - visTop;
          if (Math.abs(d) < 2) return;
          const y = Math.max(0, (scrollY?.current || 0) + d);
          if (list.scrollToOffset) list.scrollToOffset({ offset: y, animated: true });
          else list.scrollTo?.({ y, animated: true });
        });
      });
    }, Platform.OS === 'ios' ? 280 : 80);
  }, [scrollRef, scrollY, modal]);

  useEffect(() => {
    if (kbTop == null) { setPad(0); return; }
    const v = viewRef.current;
    if (!v?.measureInWindow) return;
    v.measureInWindow((x, y, w, h) => {
      // The view's own bottom vs the keyboard's top; padding doesn't change the view's frame
      setPad(Math.max(0, Math.round(y + h - kbTop)));
    });
  }, [kbTop]);

  useEffect(() => { if (pad > 0) reveal(); }, [pad, reveal]);

  return (
    <RevealContext.Provider value={reveal}>
      <View ref={viewRef} style={[style, pad > 0 && { paddingBottom: pad }]} {...rest}>
        {children}
      </View>
    </RevealContext.Provider>
  );
}

// Ref + scroll tracking for the list inside a KeyboardSafeView
export function useKeyboardScroll() {
  const ref = useRef(null);
  const y = useRef(0);
  const onScroll = useCallback((e) => { y.current = e.nativeEvent.contentOffset.y; }, []);
  return { ref, y, onScroll };
}

// Whether the keyboard is open (to drop the bottom safe-area padding under it)
export function useKeyboardOpen() {
  return useKeyboardTop() != null;
}

// TextInput that scrolls itself into view when focused while the keyboard is already open
export const KInput = React.forwardRef(function KInput({ onFocus, ...props }, ref) {
  const reveal = useRevealFocused();
  return <TextInput ref={ref} {...props} onFocus={(e) => { reveal(); onFocus?.(e); }} />;
});
