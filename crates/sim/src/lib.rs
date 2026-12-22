//! Replaying old prices. Pure functions: no files and no web in here.

mod clock;
mod jumps;

pub use clock::{candles, changed, move_to, step_back, step_forward, visible};
pub use jumps::{Session, next_session, reach_price};
