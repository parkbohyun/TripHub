import Capacitor
import UIKit

/**
 앱 안에 둔 플러그인을 등록하는 자리.

 npm 으로 설치한 플러그인은 Capacitor 가 알아서 등록하지만, 앱 타깃 안의 Swift 플러그인
 (`KakaoAuthPlugin` · `AppleAuthPlugin`)은 직접 등록해야 한다. `Main.storyboard` 의 뷰 컨트롤러 클래스가 이것이다.
 */
class TripHubViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(KakaoAuthPlugin())
        bridge?.registerPluginInstance(AppleAuthPlugin())

        /*
         **왼쪽 끝에서 밀면 뒤로 간다** — iOS 앱이라면 당연히 되는 동작인데, `WKWebView` 는
         기본값이 꺼져 있다 (사용자 지적). Capacitor 설정에는 이 항목이 없어서 여기서 켠다.

         Next.js 의 화면 이동은 `history.pushState` 라도 웹뷰의 뒤로/앞으로 목록에 들어가므로
         제스처가 그대로 `popstate` 를 일으키고, 라우터가 이전 화면을 그린다.
         카카오·애플 로그인은 시스템 창(`ASWebAuthenticationSession`·`ASAuthorizationController`)
         에서 끝나 이 목록에 남지 않으므로, 밀어서 인증 도중 화면으로 돌아가는 일은 없다.
         */
        webView?.allowsBackForwardNavigationGestures = true
    }
}
