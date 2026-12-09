import UIKit
import Capacitor

/**
 UIScene 생명주기 — **Xcode 27 SDK 로 빌드한 앱은 이게 없으면 실행 직후 종료된다**
 ("UIScene life cycle is required for apps built with this SDK").

 Capacitor 템플릿은 아직 AppDelegate 만 쓰는 옛 방식이라 직접 붙였다. 화면은
 Info.plist 의 `UISceneStoryboardFile = Main` 이 띄우고(CAPBridgeViewController),
 여기서는 URL·유니버설 링크를 Capacitor 로 넘기기만 한다. scene 을 쓰면 AppDelegate 의
 `application(_:open:)` · `continue userActivity` 는 **불리지 않는다** — 그 역할이 이쪽으로 온다.
 */
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    /// 커스텀 스킴(`kr.dhub.triphub://…`)으로 앱이 열렸을 때
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    /// 유니버설 링크(`https://trip.d-hub.kr/i/…`)로 앱이 열렸을 때
    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
