// Magic dust swirl — 8 Reanimated particles orbiting the logo area, or a slow pulse when Reduce Motion is on.
// Isolated here so tests can mock this file without touching Reanimated's native code.
import { useEffect, useRef } from "react";
import { Animated, View } from "react-native";
import { useSharedValue, withRepeat, withTiming, withDelay, useAnimatedStyle, Easing } from "react-native-reanimated";
import Reanimated from "react-native-reanimated";

const DUST_CONFIGS = [
  { radius: 72, duration: 2800, delay: 0 },
  { radius: 68, duration: 3600, delay: 400 },
  { radius: 76, duration: 3200, delay: 800 },
  { radius: 65, duration: 4100, delay: 200 },
  { radius: 80, duration: 2500, delay: 600 },
  { radius: 70, duration: 3900, delay: 1000 },
  { radius: 74, duration: 3100, delay: 300 },
  { radius: 62, duration: 4400, delay: 700 },
] as const;

function DustParticle({ radius, duration, delay, color }: {
  radius: number; duration: number; delay: number; color: string;
}) {
  const angle = useSharedValue(0);
  const opacity = useSharedValue(0.7);

  useEffect(() => {
    angle.value = withDelay(delay, withRepeat(
      withTiming(2 * Math.PI, { duration, easing: Easing.linear }),
      -1, false,
    ));
    opacity.value = withRepeat(
      withTiming(0.3, { duration: duration / 2, easing: Easing.inOut(Easing.quad) }),
      -1, true,
    );
    return () => {
      angle.value = 0;
      opacity.value = 0;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const animStyle = useAnimatedStyle(() => {
    'worklet';
    const x = Math.cos(angle.value) * radius - 3;
    const y = Math.sin(angle.value) * radius - 3;
    return { transform: [{ translateX: x }, { translateY: y }], opacity: opacity.value };
  });

  return (
    <Reanimated.View
      testID="magic-dust-particle"
      style={[{ position: 'absolute', width: 6, height: 6, borderRadius: 3, backgroundColor: color, top: '50%', left: '50%' }, animStyle]}
    />
  );
}

/** Slow breathing pulse shown instead of particles when Reduce Motion is enabled. */
function SlowPulse({ color }: { color: string }) {
  const opacity = useRef(new Animated.Value(0.18)).current;
  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.42, duration: 2800, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.18, duration: 2800, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [opacity]);
  return (
    <Animated.View
      testID="slow-pulse"
      style={{ position: 'absolute', width: 80, height: 80, borderRadius: 40, backgroundColor: color, opacity }}
    />
  );
}

/** Orbiting magic dust swirl (or slow pulse when Reduce Motion is on). Hidden on failure. */
export function MagicDust({ color, reduceMotion }: { color: string; reduceMotion?: boolean }) {
  if (reduceMotion) return <SlowPulse color={color} />;
  return (
    <>
      {DUST_CONFIGS.map((cfg, i) => (
        <DustParticle key={i} radius={cfg.radius} duration={cfg.duration} delay={cfg.delay} color={color} />
      ))}
    </>
  );
}
