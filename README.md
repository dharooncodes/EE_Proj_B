# EE_Proj_B

# Diagnosis Unknown
**Clinical Reasoning Game**

Diagnosis Unknown is an interactive, browser-based clinical reasoning game that puts players in the shoes of a medical investigator. Players must diagnose complex patient cases by reviewing medical histories, unlocking evidence, and managing limited resources (moves) to reach the correct medical conclusion.

## 🌟 Key Features

* **Interactive Patient Story:** Scroll through a dynamic timeline of patient interactions, nurse notes, and doctor observations.
* **Evidence Workspace:** A comprehensive dashboard to track symptom timelines, key symptoms, medications, and underlying clinical context.
* **Resource Management:** Players are given a limited number of "moves" to spend on investigation actions such as ordering ECGs, reviewing blood results, or interviewing the patient.
* **Expert Assistance:** Spend moves to consult senior doctors or use the "ARIA" AI assistant to ask yes/no questions.
* **Risk & Reward Scoring:** Submit your final diagnosis by selecting a hypothesis category and declaring your confidence level. High confidence yields high rewards, but heavily penalizes incorrect answers.
* **Persistent Progress:** Track your score, current streak, and save your game state to return later.

## 🚀 Getting Started

*(Note: Adjust the commands below based on your specific tech stack. These are standard web application instructions.)*

### Prerequisites
* Node.js (v16 or higher)
* npm or yarn

### Installation

1. Clone the repository:
   ```bash
   git clone https://github.com/yourusername/diagnosis-unknown.git
   ```
2. Navigate to the project directory:
   ```bash
   cd diagnosis-unknown
   ```
3. Install dependencies:
   ```bash
   npm install
   ```

### Running the Application

To start the development server, run:
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser to view the game.

## 🛠️ Architecture Overview

The application interface is divided into three main operational panels:
1. **Patient Story (Left):** Chronological event tracking and quick-note taking.
2. **Case Workspace (Center):** Data synthesis, symptom timelines, and evidence unlocking.
3. **Decision & Action (Right):** The primary game loop for formulating hypotheses, setting confidence levels, and submitting final diagnoses. 

For a complete list of system capabilities, please refer to the `requirements.md` file included in this repository.

## 📄 License
This project is licensed under the MIT License.

