// The desktop shell's real front.rs, driven from stdin: "up <port>" / "down".
#[allow(dead_code)]
mod front;
use std::io::BufRead;
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let public: u16 = args[1].parse().unwrap();
    let sock = std::path::PathBuf::from(&args[2]);
    let f = front::Front::open(public, &sock).expect("front");
    eprintln!("front holding {public}");
    for line in std::io::stdin().lock().lines().flatten() {
        let mut w = line.split_whitespace();
        match w.next() {
            Some("up") => { let p: u16 = w.next().unwrap().parse().unwrap(); f.up(p); eprintln!("front up -> {p}"); }
            Some("down") => { f.down(); eprintln!("front down"); }
            _ => {}
        }
    }
}
