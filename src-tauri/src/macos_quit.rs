//! Quitting from the Dock, or by logging out, reaches macOS apps as `applicationShouldTerminate:`.
//! Tauri does not handle it (tauri-apps/tauri#9198) and would exit without asking about unsaved
//! text, so the method is added to the existing application delegate.

use std::ffi::c_char;
use std::sync::atomic::Ordering;
use std::sync::OnceLock;

use objc2::ffi::class_addMethod;
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{class, msg_send, sel};
use tauri::{AppHandle, Manager};

const TERMINATE_CANCEL: usize = 0;
const TERMINATE_NOW: usize = 1;

static APP: OnceLock<AppHandle> = OnceLock::new();

extern "C-unwind" fn should_terminate(_: &AnyObject, _: Sel, _: *mut AnyObject) -> usize {
    if !crate::UNSAVED.load(Ordering::Relaxed) {
        return TERMINATE_NOW;
    }
    match APP.get().and_then(|app| app.get_webview_window("main")) {
        // The page asks the user and destroys the window if the text may go.
        Some(window) if window.close().is_ok() => {
            let _ = window.set_focus();
            TERMINATE_CANCEL
        }
        _ => TERMINATE_NOW,
    }
}

/// Must run on the main thread after Tauri has installed its delegate, so call it from `setup`.
pub fn install(app: &AppHandle) {
    let _ = APP.set(app.clone());
    unsafe {
        let application: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let delegate: *mut AnyObject = msg_send![application, delegate];
        let Some(delegate) = delegate.as_ref() else {
            return;
        };
        let imp = std::mem::transmute::<
            extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> usize,
            Imp,
        >(should_terminate);
        let class = delegate.class() as *const AnyClass as *mut AnyClass;
        // Returns NSUInteger and takes self, _cmd and the sender.
        let types: *const c_char = c"Q@:@".as_ptr();
        class_addMethod(class, sel!(applicationShouldTerminate:), imp, types);
    }
}
