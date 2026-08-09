import { View } from 'react-native';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';

/**
 * App-wide touch observation.
 *
 * WHY THE CAPTURE PHASE: onTouchStartCapture / Move / End fire on the way DOWN
 * the tree, before any descendant claims the responder. That means every touch
 * is observed without this View ever becoming the responder itself, so existing
 * Pressable, ScrollView and PanResponder behaviour is completely unaffected. The
 * non-capture handlers would only fire for touches nothing else handled.
 *
 * WHY IT MATTERS: the Navi, OCR and Compte tabs are entirely native. Without
 * this, those tabs would contribute active time to the denominator of every rate
 * while producing no events at all — making a struggling user look calm simply
 * because they were on a screen nobody was listening to.
 *
 * WebView content is the exception: those touches are consumed inside the web
 * engine and never surface here, which is what the injected profiling script
 * covers instead.
 */
export default function NaviTouchCapture({ children, style }) {
  const agent = getSharedNaviUserStateAgent();

  const point = (event) => {
    const touch = event.nativeEvent;
    return { x: touch.pageX, y: touch.pageY };
  };

  return (
    <View
      style={[{ flex: 1 }, style]}
      collapsable={false}
      onTouchStartCapture={(event) => agent.recordTouchStart(point(event))}
      onTouchMoveCapture={(event) => agent.recordTouchMove(point(event))}
      onTouchEndCapture={(event) => agent.recordTouchEnd(point(event))}
      onTouchCancelCapture={() => agent.recordTouchCancel()}
    >
      {children}
    </View>
  );
}
