import React from 'react';
import renderer, { act } from 'react-test-renderer';
import CodecVideo from '../src/CodecVideo';

global.IS_REACT_ACT_ENVIRONMENT = true;
const mockSeek = jest.fn();
let mockVlcProps;
let mockVideoProps;
jest.mock('react-native-video', () => {
  const React = require('react');
  return { __esModule: true, default: React.forwardRef((props, ref) => {
    mockVideoProps = props;
    React.useImperativeHandle(ref, () => ({ seek: mockSeek }));
    return null;
  }) };
});
jest.mock('react-native-vlc-media-player', () => {
  const React = require('react');
  return { VLCPlayer: React.forwardRef((props, ref) => {
    mockVlcProps = props;
    React.useImperativeHandle(ref, () => ({ seek: mockSeek }));
    return null;
  }) };
}, { virtual: true });

beforeEach(() => { mockSeek.mockClear(); mockVlcProps = undefined; mockVideoProps = undefined; });
test('ByteVC2 uses VLC and adapts time, pause, seek and ready events', async () => {
  const ref = React.createRef();
  const onLoad = jest.fn(), onProgress = jest.fn(), onReadyForDisplay = jest.fn();
  let tree;
  await act(() => { tree = renderer.create(<CodecVideo ref={ref} source={{ uri: 'file:///episode.mp4' }}
    codec="ByteVC2" paused muted volume={0} onLoad={onLoad} onProgress={onProgress}
    onReadyForDisplay={onReadyForDisplay} />); });
  expect(mockVlcProps.paused).toBe(true);
  expect(mockVlcProps.muted).toBe(true);
  expect(mockVlcProps.volume).toBe(0);
  const originalSource = mockVlcProps.source;
  await act(() => tree.update(<CodecVideo ref={ref} source={{ uri: 'file:///episode.mp4' }}
    codec="ByteVC2" paused={false} muted volume={0} onLoad={onLoad} onProgress={onProgress}
    onReadyForDisplay={onReadyForDisplay} />));
  expect(mockVlcProps.source).toBe(originalSource);
  expect(mockVlcProps.autoplay).toBe(false);
  expect(mockVlcProps.paused).toBe(false);
  await act(() => { mockVlcProps.onLoad({duration: 60000}); mockVlcProps.onProgress({duration:60000, currentTime:15000}); });
  expect(onLoad).toHaveBeenCalledWith(expect.objectContaining({duration:60}));
  expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({currentTime:15}));
  expect(onReadyForDisplay).toHaveBeenCalledTimes(1);
  ref.current.seek(30);
  expect(mockSeek).toHaveBeenCalledWith(0.5);
  await act(() => tree.unmount());
});

test('H.264 retains the normal player and seconds-based seeking', async () => {
  const ref = React.createRef();
  let tree;
  await act(() => { tree = renderer.create(<CodecVideo ref={ref} source={{uri:'file:///normal.mp4'}} codec="h264" />); });
  expect(mockVideoProps.source.uri).toBe('file:///normal.mp4');
  expect(mockVlcProps).toBeUndefined();
  ref.current.seek(30);
  expect(mockSeek).toHaveBeenCalledWith(30);
  await act(() => tree.unmount());
});
