@0xf8f3566b8a1775b0;

using Spk = import "/sandstorm/package.capnp";

const pkgdef :Spk.PackageDefinition = (
  id = "v9w7zn9nh7n7wxq4te27cdwexsrwr227dmxjhds0dbe5ewnfdd70",

  manifest = (
    appTitle = (defaultText = "Chat"),
    appVersion = 0,
    appMarketingVersion = (defaultText = "0.1.0"),

    actions = [
      (
        nounPhrase = (defaultText = "chat"),
        command = .myCommand,
      ),
    ],
    continueCommand = .myCommand,

    metadata = (
      icons = (),
      website = "https://sandstorm.io",
      codeUrl = "https://github.com/",
      license = (none = void),
      categories = [],
      author = (
        contactEmail = "michael@example.com",
        upstreamAuthor = "Sandstorm app packager",
      ),
      shortDescription = (defaultText = "AI chat"),
      screenshots = [],
    ),
  ),

  sourceMap = (
    searchPath = [
      (sourcePath = "."),
      (
        sourcePath = "/",
        hidePaths = [
          "home",
          "proc",
          "sys",
          "etc/passwd",
          "etc/hosts",
          "etc/host.conf",
          "etc/nsswitch.conf",
          "etc/resolv.conf",
        ],
      ),
    ],
  ),

  fileList = "sandstorm-files.list",
  alwaysInclude = [
    "/opt/app/package.json",
    "/opt/app/src",
    "/opt/app/public",
  ],

  bridgeConfig = (
    viewInfo = (
      permissions = [],
      roles = [
        (
          title = (defaultText = "user"),
          permissions = [],
          verbPhrase = (defaultText = "can chat"),
          description = (defaultText = "Users can connect an LLM API capability and chat."),
        ),
      ],
    ),
  ),
);

const myCommand :Spk.Manifest.Command = (
  argv = ["/sandstorm-http-bridge", "8000", "--", "/bin/bash", "/opt/app/.sandstorm/launcher.sh"],
  environ = [
    (key = "PATH", value = "/usr/local/bin:/usr/bin:/bin"),
    (key = "SANDSTORM", value = "1"),
    (key = "APP_DATA_DIR", value = "/var/chatgpt-like"),
  ],
);
