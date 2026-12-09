import AuthenticationServices
import Capacitor
import CryptoKit
import UIKit
import WebKit

/**
 카카오 로그인을 **시스템 인증 창(`ASWebAuthenticationSession`)** 으로 띄운다.
 (`docs/appstore-release.md` 3-3 의 A 안)

 ## 왜
 앱은 App-Bound Domains 를 켠다 — 웹뷰에서 서비스 워커(오프라인 지출 입력)가 살려면 필요하다.
 그러면 웹뷰가 `kauth.kakao.com` 으로 나갈 수 없다. 시스템 인증 창은 사파리와 쿠키를 공유하므로
 사파리에 카카오 로그인이 남아 있으면 바로 통과하고, "카카오톡으로 로그인" 도 정상으로 돈다.

 ## 흐름
 1. 웹뷰가 `/api/auth/kakao/start` 로 가려 하면 **여기서 가로챈다** (`shouldOverrideLoad`).
    웹 코드는 바꾸지 않는다 — 로그인 화면과 설정의 "연결" 버튼이 같은 주소를 쓴다.
 2. PKCE verifier 를 만들고 `?app=ios&challenge=…` 를 붙여 시스템 인증 창으로 연다.
 3. 서버 콜백이 `kr.dhub.triphub://auth?code=…` 로 돌아오면 창이 닫힌다.
 4. 웹뷰로 `/api/auth/kakao/app-complete?code=…&verifier=…` 를 연다 → 웹뷰 쪽에 세션 쿠키.

 서버 쪽 설명은 `src/server/app-handoff.ts`.
 */
@objc(KakaoAuthPlugin)
public class KakaoAuthPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "KakaoAuthPlugin"
    public let jsName = "KakaoAuth"
    /// JS 에서 부를 메서드는 없다 — 네비게이션 가로채기만 한다
    public let pluginMethods: [CAPPluginMethod] = []

    /// `src/server/app-handoff.ts` 의 `APP_CALLBACK` 과 같아야 한다
    private let callbackScheme = "kr.dhub.triphub"
    private let startPath = "/api/auth/kakao/start"
    private let completePath = "/api/auth/kakao/app-complete"

    /// 세션이 끝날 때까지 잡아 둔다 — 놓치면 창이 바로 닫힌다
    private var session: ASWebAuthenticationSession?

    override public func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        guard let url = navigationAction.request.url,
              let server = bridge?.config.serverURL,
              url.host == server.host,
              url.path == startPath else {
            return nil // 판단하지 않는다 — Capacitor 기본 처리로
        }
        DispatchQueue.main.async { [weak self] in self?.startLogin(from: url, server: server) }
        return true // 웹뷰 이동은 취소
    }

    private func startLogin(from startURL: URL, server: URL) {
        guard session == nil else { return } // 버튼 연타

        let verifier = Self.makeVerifier()
        guard var components = URLComponents(url: startURL, resolvingAgainstBaseURL: false) else { return }
        var items = (components.queryItems ?? []).filter { $0.name != "app" && $0.name != "challenge" }
        items.append(URLQueryItem(name: "app", value: "ios"))
        items.append(URLQueryItem(name: "challenge", value: Self.challenge(of: verifier)))
        components.queryItems = items
        guard let authURL = components.url else { return }

        let session = ASWebAuthenticationSession(url: authURL, callbackURLScheme: callbackScheme) { [weak self] callbackURL, error in
            DispatchQueue.main.async {
                self?.session = nil
                // 이용자가 창을 닫았으면 아무것도 하지 않는다 — 보던 로그인 화면에 그대로 있는다
                if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin { return }
                guard let callbackURL = callbackURL else { return }
                self?.finish(callbackURL: callbackURL, verifier: verifier, server: server)
            }
        }
        session.presentationContextProvider = self
        // 사파리의 카카오 로그인 쿠키를 같이 쓴다 (true 면 매번 아이디·비밀번호를 친다)
        session.prefersEphemeralWebBrowserSession = false
        self.session = session
        session.start()
    }

    private func finish(callbackURL: URL, verifier: String, server: URL) {
        let query = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let value = { (name: String) in query.first(where: { $0.name == name })?.value }

        var target = URLComponents(url: server, resolvingAgainstBaseURL: false)
        if let code = value("code") {
            target?.path = completePath
            target?.queryItems = [URLQueryItem(name: "code", value: code),
                                  URLQueryItem(name: "verifier", value: verifier)]
        } else {
            target?.path = "/login"
            target?.queryItems = [URLQueryItem(name: "e", value: value("error") ?? "exchange_failed")]
        }
        guard let url = target?.url else { return }
        _ = bridge?.webView?.load(URLRequest(url: url))
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }

    /// RFC 7636: 32바이트 난수 → base64url 43자
    private static func makeVerifier() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return base64url(Data(bytes))
    }

    private static func challenge(of verifier: String) -> String {
        base64url(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    private static func base64url(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
