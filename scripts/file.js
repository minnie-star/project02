// Upload image and send to avatar API
async function generateAvatar(imageFile) {
  const formData = new FormData();
  formData.append("image", imageFile);

  const response = await fetch("https://api.avatarai.com/generate", {
    method: "POST",
    headers: { "Authorization": "Bearer YOUR_API_KEY" },
    body: formData
  });

  const data = await response.json();
  return data.avatarUrl; // URL to rendered avatar
}

// Send hairstyle prompt to rendering model
async function renderHairstyle(avatarUrl, promptText) {
  const response = await fetch("https://api.hairstylegen.com/render", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer YOUR_API_KEY"
    },
    body: JSON.stringify({
      avatar: avatarUrl,
      prompt: promptText
    })
  });

  const data = await response.json();
  return data.styledImageUrl; // Final image with hairstyle
}

// Example usage
const imageFile = document.querySelector("#upload").files[0];
const promptText = document.querySelector("#prompt").value;

generateAvatar(imageFile)
  .then(avatarUrl => renderHairstyle(avatarUrl, promptText))
  .then(finalImage => {
    document.querySelector("#preview").src = finalImage;
  });