//! Ways for ffmpeg to hand over several outputs at once.

#[cfg(unix)]
mod system {
    use std::io;
    use std::os::fd::{AsRawFd, OwnedFd};

    use tokio::net::UnixStream;
    use tokio::process::Command;

    /// Where the first one is, after those that every program has.
    const FIRST: i32 = 3;

    pub type Output = UnixStream;

    pub struct Pipes {
        theirs: Vec<OwnedFd>,
        ours: Vec<UnixStream>,
    }

    impl Pipes {
        pub fn new(count: usize) -> io::Result<Self> {
            let (mut theirs, mut ours) = (Vec::new(), Vec::new());
            for _ in 0..count {
                let (their, our) = std::os::unix::net::UnixStream::pair()?;
                our.set_nonblocking(true)?;
                ours.push(UnixStream::from_std(our)?);
                theirs.push(their.into());
            }
            Ok(Self { theirs, ours })
        }

        /// What ffmpeg calls the one with this number.
        pub fn name(&self, index: usize) -> String {
            format!("pipe:{}", FIRST as usize + index)
        }

        /// The program gets its ends under numbers from 3 on.
        pub fn hand_over(self, command: &mut Command) -> Vec<Output> {
            let theirs = self.theirs;
            let give = move || {
                let above = FIRST + theirs.len() as i32;
                // First out of the way of each other, then to where they belong.
                let mut moved = [0; 64];
                for (i, fd) in theirs.iter().enumerate() {
                    // SAFETY: `fcntl` is allowed between fork and exec, as is `dup2` below.
                    moved[i] = unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_DUPFD_CLOEXEC, above) };
                    if moved[i] < 0 {
                        return Err(io::Error::last_os_error());
                    }
                }
                for (i, moved) in moved[..theirs.len()].iter().enumerate() {
                    // SAFETY: both are open, or about to be replaced.
                    if unsafe { libc::dup2(*moved, FIRST + i as i32) } < 0 {
                        return Err(io::Error::last_os_error());
                    }
                }
                Ok(())
            };
            // SAFETY: nothing in there takes memory or a lock.
            unsafe { command.pre_exec(give) };
            self.ours
        }
    }
}

#[cfg(windows)]
mod system {
    use std::io;
    use std::pin::Pin;
    use std::task::{ready, Context, Poll};

    use tokio::io::{AsyncRead, ReadBuf};
    use tokio::net::windows::named_pipe::{NamedPipeServer, PipeMode, ServerOptions};
    use tokio::process::Command;

    /// A pipe with a name that nobody can guess, for one program on this computer.
    pub struct Output {
        pipe: NamedPipeServer,
        is_open: bool,
    }

    pub struct Pipes(Vec<(String, Output)>);

    impl Pipes {
        pub fn new(count: usize) -> io::Result<Self> {
            let make = |_| {
                let mut random = [0; 16];
                aws_lc_rs::rand::fill(&mut random).map_err(io::Error::other)?;
                let name: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
                let name = format!(r"\\.\pipe\slyng-{name}");
                let pipe = ServerOptions::new()
                    .access_outbound(false)
                    .first_pipe_instance(true)
                    .reject_remote_clients(true)
                    .max_instances(1)
                    .in_buffer_size(1 << 20)
                    .pipe_mode(PipeMode::Byte)
                    .create(&name)?;
                let is_open = false;
                Ok((name, Output { pipe, is_open }))
            };
            Ok(Self((0..count).map(make).collect::<io::Result<_>>()?))
        }

        pub fn name(&self, index: usize) -> String {
            self.0[index].0.clone()
        }

        pub fn hand_over(self, command: &mut Command) -> Vec<Output> {
            // They exist already, as far as ffmpeg can see.
            command.arg("-y");
            self.0.into_iter().map(|(_, output)| output).collect()
        }
    }

    impl AsyncRead for Output {
        fn poll_read(
            mut self: Pin<&mut Self>,
            cx: &mut Context,
            buffer: &mut ReadBuf,
        ) -> Poll<io::Result<()>> {
            if !self.is_open {
                // Nothing to read until ffmpeg opens it.
                let connected = {
                    let mut connecting = std::pin::pin!(self.pipe.connect());
                    std::future::Future::poll(connecting.as_mut(), cx)
                };
                ready!(connected)?;
                self.is_open = true;
            }
            match ready!(Pin::new(&mut self.pipe).poll_read(cx, buffer)) {
                // The other end is closed, which is how it ends.
                Err(error) if error.kind() == io::ErrorKind::BrokenPipe => Poll::Ready(Ok(())),
                other => Poll::Ready(other),
            }
        }
    }
}

pub use system::{Output, Pipes};
