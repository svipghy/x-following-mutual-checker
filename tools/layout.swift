// Local, nonpersistent WebKit rendering fixture; no browser profile or live account.
import AppKit
import WebKit
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let cfg = WKWebViewConfiguration()
cfg.websiteDataStore = .nonPersistent()
let root = FileManager.default.currentDirectoryPath
func read(_ name:String) -> String {
    guard let text = try? String(contentsOfFile: root + "/" + name, encoding:.utf8) else {print("Missing \(name)");exit(1)}
    return text
}
let js = read("tools/layout-fixture.js") + "\n" + read("relations.js") + "\n" + read("scanner.js") + "\n" + read("panel.js")
let view = WKWebView(frame:NSRect(x:0,y:0,width:1024,height:768),configuration:cfg)
class Runner:NSObject, WKNavigationDelegate {
    var sizes = [(1024,768),(320,480),(568,320)]
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){ run() }
    func run(){
        if sizes.isEmpty {exit(0)}
        let (w,h) = sizes.removeFirst()
        view.setFrameSize(NSSize(width:w,height:h))
        DispatchQueue.main.asyncAfter(deadline:.now()+0.3){
            view.evaluateJavaScript("checkLayout(\(w),\(h))"){ value,err in
                if let error = err {print(error.localizedDescription, error);exit(1)}
                guard let result = value as? String, result.hasPrefix("PASS") else {print(value ?? "No result");exit(1)}
                print(result);self.run()
            }
        }
    }
}
let runner=Runner()
view.navigationDelegate=runner
view.loadHTMLString("<!doctype html><meta charset=utf-8><body><a data-testid='AppTabBar_Profile_Link' href='/alice'>Profile</a><script>" + js + "</script></body>",baseURL:nil)
DispatchQueue.main.asyncAfter(deadline:.now()+15){print("Timeout");exit(1)}
RunLoop.main.run()
