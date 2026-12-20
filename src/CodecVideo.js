import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import Video from 'react-native-video';
import { VLCPlayer } from 'react-native-vlc-media-player';

/** Keep the page's react-native-video controls while VLC handles ByteVC2. */
const CodecVideo = forwardRef(function CodecVideo({ codec, source, onLoadStart, onLoad,
  onProgress, onReadyForDisplay, onBuffer, onEnd, onError, ...props }, ref) {
  const player = useRef(null);
  const autoplay = useRef(!props.paused).current;
  const duration = useRef(0);
  const loaded = useRef(false);
  const ready = useRef(false);
  const isVlc = String(codec || '').trim().toLowerCase() === 'bytevc2';
  const vlcSource = useMemo(() => ({ uri: source?.uri || '' }), [source?.uri]);
  useImperativeHandle(ref, () => ({
    seek(seconds) {
      if (isVlc) {
        if (duration.current > 0) player.current?.seek(Math.max(0, Math.min(1, seconds / duration.current)));
      } else player.current?.seek(seconds);
    },
    setFullScreen(value) { if (!isVlc) player.current?.setFullScreen?.(value); },
  }), [isVlc]);
  useEffect(() => {
    duration.current = 0; loaded.current = false; ready.current = false;
    if (isVlc) onLoadStart?.();
  }, [source?.uri, isVlc]);
  if (!isVlc) return <Video ref={player} source={source} {...props} onLoadStart={onLoadStart}
    onLoad={onLoad} onProgress={onProgress} onReadyForDisplay={onReadyForDisplay}
    onBuffer={onBuffer} onEnd={onEnd} onError={onError} />;
  const updateDuration = milliseconds => {
    const seconds = Math.max(0, Number(milliseconds) / 1000 || 0);
    if (seconds > 0) duration.current = seconds;
    if (!loaded.current && seconds > 0) {
      loaded.current = true;
      onLoad?.({ duration: seconds, currentTime: 0 });
    }
  };
  return <VLCPlayer ref={player} source={vlcSource} style={props.style}
    autoplay={autoplay} paused={props.paused} muted={props.muted}
    volume={Math.round((props.volume ?? 1) * 100)} rate={props.rate ?? 1} repeat={props.repeat}
    onLoad={value => updateDuration(value.duration)}
    onProgress={value => {
      updateDuration(value.duration);
      const currentTime = Math.max(0, Number(value.currentTime) / 1000 || 0);
      if (!ready.current && currentTime > 0) { ready.current = true; onReadyForDisplay?.(); }
      onProgress?.({ currentTime, seekableDuration: duration.current, playableDuration: duration.current });
    }}
    onBuffering={() => onBuffer?.({ isBuffering: true })}
    onPlaying={() => onBuffer?.({ isBuffering: false })}
    onEnd={onEnd} onError={onError} />;
});
export default CodecVideo;
