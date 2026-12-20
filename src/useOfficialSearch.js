import React, { useEffect, useMemo, useState } from 'react';
import { Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { SITE, officialPage, createOfficialSearch } from '../packages/hongguo-media/src/official-search';

const page = { uri: SITE };
const allowNavigation = request => officialPage(request.url);
const ignoreWindow = () => {};

export default function useOfficialSearch() {
  const [job, render] = useState(null);
  const bridge = useMemo(() => createOfficialSearch(render), []);
  useEffect(() => bridge.cancel, [bridge]);
  // Android WebView's incognito option clears cookies for the entire host.
  // Never enable it there. Reject other navigations here, before external linking.
  const view = job ? <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}>
    <WebView key={job.id} source={page} incognito={Platform.OS === 'ios'} sharedCookiesEnabled={false}
      thirdPartyCookiesEnabled={false} cacheEnabled={false} allowFileAccess={false} mixedContentMode="never"
      mediaPlaybackRequiresUserAction javaScriptCanOpenWindowsAutomatically={false}
      originWhitelist={['*']} onShouldStartLoadWithRequest={allowNavigation} onOpenWindow={ignoreWindow}
      injectedJavaScript={job.script} injectedJavaScriptForMainFrameOnly
      onMessage={event => job.receive(event.nativeEvent)} onError={job.fail}
      onContentProcessDidTerminate={job.fail} onRenderProcessGone={job.fail} />
  </View> : null;
  return { webRequest: bridge.request, view };
}
