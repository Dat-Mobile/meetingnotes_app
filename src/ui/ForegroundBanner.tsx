import { useEffect, useRef } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text } from 'react-native';
import type { Notification } from 'expo-notifications';

interface Props {
  notification: Notification;
  meetingId: string;
  onDismiss: () => void;
  onPress: (meetingId: string) => void;
}

// Approximate status-bar height used to position the banner below it.
const STATUS_BAR_HEIGHT = Platform.OS === 'ios' ? 50 : 28;
const AUTO_DISMISS_MS = 5000;

/**
 * In-app notification banner shown when a push notification arrives while the
 * app is foregrounded. Slides in from the top, auto-dismisses after 5 s, and
 * navigates to /meeting/[id] when tapped.
 *
 * We suppress the system alert (setNotificationHandler returns
 * shouldShowAlert: false) so only this banner is ever displayed.
 */
export function ForegroundBanner({ notification, meetingId, onDismiss, onPress }: Props) {
  const translateY = useRef(new Animated.Value(-120)).current;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    Animated.spring(translateY, {
      toValue: 0,
      useNativeDriver: true,
      friction: 9,
      tension: 120,
    }).start();

    const timer = setTimeout(() => onDismissRef.current(), AUTO_DISMISS_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [translateY]);

  const title = notification.request.content.title ?? 'Notification';
  const body = notification.request.content.body;

  return (
    <Animated.View style={[styles.container, { transform: [{ translateY }] }]}>
      <Pressable
        style={styles.inner}
        onPress={() => onPress(meetingId)}
        android_ripple={{ color: 'rgba(255,255,255,0.15)' }}
      >
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {!!body && (
          <Text style={styles.body} numberOfLines={2}>
            {body}
          </Text>
        )}
        <Text style={styles.cta}>Tap to open →</Text>
      </Pressable>
      <Pressable style={styles.dismissBtn} onPress={onDismiss} hitSlop={12}>
        <Text style={styles.dismissText}>✕</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: STATUS_BAR_HEIGHT,
    left: 12,
    right: 12,
    backgroundColor: '#1f2937',
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 10,
    zIndex: 9999,
  },
  inner: {
    flex: 1,
    paddingVertical: 14,
    paddingLeft: 16,
    paddingRight: 4,
  },
  title: {
    color: '#f9fafb',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  body: {
    color: '#d1d5db',
    fontSize: 13,
    lineHeight: 18,
  },
  cta: {
    color: '#60a5fa',
    fontSize: 12,
    marginTop: 4,
    fontWeight: '600',
  },
  dismissBtn: {
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  dismissText: {
    color: '#9ca3af',
    fontSize: 16,
    fontWeight: '500',
  },
});
