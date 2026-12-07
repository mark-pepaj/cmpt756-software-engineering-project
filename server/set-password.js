// Sets or resets a user's password: npm --prefix packages run set-password -- user@example.com
// Prompts for the password without echoing it, or reads it from piped stdin.
const readline = require("node:readline");
const { hashPassword, minPasswordLength: minLength } = require("./passwords");
const db = require("./db");

function promptHidden(question) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    let muted = false;
    rl._writeToOutput = (text) => {
        if (!muted) process.stdout.write(text);
    };
    return new Promise((resolve) => {
        rl.question(question, (answer) => {
            rl.close();
            if (process.stdin.isTTY) process.stdout.write("\n");
            resolve(answer);
        });
        muted = true;
    });
}

async function main() {
    const email = process.argv[2];
    if (!email) {
        throw new Error("Usage: npm --prefix packages run set-password -- <email>");
    }
    const password = await promptHidden(`New password for ${email}: `);
    if (password.length < minLength) {
        throw new Error(`Use at least ${minLength} characters.`);
    }
    if (process.stdin.isTTY && password !== await promptHidden("Repeat the password: ")) {
        throw new Error("The passwords don't match.");
    }
    if (!await db.setPassword(email, await hashPassword(password))) {
        throw new Error("No single user has that email.");
    }
    console.log(`Password set for ${email}.`);
}

main()
    .catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    })
    .finally(() => db.closePool());
