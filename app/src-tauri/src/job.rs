//! A Windows job object that ends the backend process tree with the application.

use std::process::Child;

#[cfg(windows)]
mod imp {
    use std::io;
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::process::Child;

    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_BREAKAWAY_OK,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JobObjectExtendedLimitInformation, SetInformationJobObject,
    };
    use windows::core::PCWSTR;

    /// Closing the last handle, also when this process dies, kills every process in the job,
    /// except the ones started with `CREATE_BREAKAWAY_FROM_JOB`: a training run survives the
    /// app, and the next backend adopts it.
    pub struct Job {
        _handle: OwnedHandle,
    }

    impl Job {
        pub fn for_child(child: &Child) -> io::Result<Self> {
            // SAFETY: the new handle is owned by `job` at once, the limit structure outlives the
            // call that reads it, and the child handle is open for as long as `child` is.
            unsafe {
                let handle = CreateJobObjectW(None, PCWSTR::null())?;
                let job = Job {
                    _handle: OwnedHandle::from_raw_handle(handle.0),
                };
                let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                limits.BasicLimitInformation.LimitFlags =
                    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
                SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    (&raw const limits).cast(),
                    size_of_val(&limits) as u32,
                )?;
                AssignProcessToJobObject(handle, HANDLE(child.as_raw_handle()))?;
                Ok(job)
            }
        }

        /// The job's limit flags.
        #[cfg(test)]
        pub fn limit_flags(&self) -> io::Result<u32> {
            use windows::Win32::System::JobObjects::QueryInformationJobObject;

            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            // SAFETY: the handle is open for as long as `self` is, and the structure outlives
            // the call that fills it.
            unsafe {
                QueryInformationJobObject(
                    Some(HANDLE(self._handle.as_raw_handle())),
                    JobObjectExtendedLimitInformation,
                    (&raw mut limits).cast(),
                    size_of_val(&limits) as u32,
                    None,
                )?;
            }
            Ok(limits.BasicLimitInformation.LimitFlags.0)
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use std::io;
    use std::process::Child;

    pub struct Job;

    impl Job {
        pub fn for_child(_child: &Child) -> io::Result<Self> {
            Ok(Job)
        }
    }
}

pub use imp::Job;

/// Puts `child` in a new kill-on-close job.
pub fn contain(child: &Child) -> std::io::Result<Job> {
    Job::for_child(child)
}

#[cfg(all(test, windows))]
mod tests {
    use std::process::{Command, Stdio};

    use super::*;

    #[test]
    fn dropping_the_job_ends_the_process() {
        let mut child = Command::new("cmd")
            .args(["/c", "pause"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .expect("cmd starts");
        let job = contain(&child).expect("the child joins a job");
        assert!(child.try_wait().expect("status").is_none());

        // The write end of stdin stays open, so only the job can end the process.
        let stdin = child.stdin.take();
        drop(job);
        child.wait().expect("the process ends");
        drop(stdin);
    }

    #[test]
    fn processes_may_leave_the_job_when_they_ask_to() {
        use windows::Win32::System::JobObjects::{
            JOB_OBJECT_LIMIT_BREAKAWAY_OK, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };

        let mut child = Command::new("cmd")
            .args(["/c", "pause"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .expect("cmd starts");
        let job = contain(&child).expect("the child joins a job");
        let flags = job.limit_flags().expect("the limits can be read");
        assert_ne!(flags & JOB_OBJECT_LIMIT_BREAKAWAY_OK.0, 0);
        assert_ne!(flags & JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE.0, 0);
        drop(job);
        child.wait().expect("the process ends");
    }
}
