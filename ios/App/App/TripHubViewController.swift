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
    }
}
